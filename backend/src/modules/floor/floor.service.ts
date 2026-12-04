import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { eq } from 'drizzle-orm';
import type { Env } from '../../config/env.schema.js';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors/domain-error.js';
import { acceptsTableQr, DEFAULT_QR_SECRET } from '../../core/qr/qr-token.js';
import { Clock, formatDbTime } from '../../core/time/time.js';
import { orders } from '../../database/schema/index.js';
import { presentTable } from '../catalog/catalog.presenter.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { TableStateRepository } from '../table-state/table-state.repository.js';
import { VenueActivityService } from '../venue-activity/venue-activity.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { checkNumber, presentOrder, presentStaffOrder } from '../orders/order.presenter.js';
import { type OrderRecord, OrdersRepository } from '../orders/orders.repository.js';
import { PaymentsService } from '../payments/payments.service.js';
import { ORDER_READY, type OrderReadyEvent, WAITER_CALLED, type WaiterCalledEvent } from '../staff-live/staff-live.events.js';
import { type FloorListFilter, isOrderStatus, orderTransition, stageTimes } from './domain/order-flow.js';
import { FloorRepository, type SessionRow, type StaffCallRow, type WaiterCallRow } from './floor.repository.js';

const REASONS = ['order', 'bill', 'question', 'other', 'initial'];
export { ORDER_STATUSES } from './domain/order-flow.js';

export function presentSession(s: SessionRow) {
  return {
    id: s.id,
    user_id: s.userId,
    venue_id: s.venueId,
    table_id: s.tableId,
    ...(s.reservationId ? { reservation_id: s.reservationId } : {}),
    status: s.status,
    started_at: formatDbTime(s.startedAt),
    ...(s.closedAt ? { closed_at: formatDbTime(s.closedAt) } : {}),
    // A walk-in must free the table by then for its next booking (BACKEND_TASKS №43).
    ...(s.releaseBy ? { release_by: formatDbTime(s.releaseBy) } : {}),
  };
}

export function presentCall(c: WaiterCallRow | StaffCallRow) {
  const staff = 'tableNumber' in c ? c : undefined;
  return {
    id: c.id,
    session_id: c.sessionId,
    venue_id: c.venueId,
    table_id: c.tableId,
    // Which table, who goes there and how long the guest waited (BACKEND_TASKS №52).
    ...(staff?.tableNumber ? { table_number: staff.tableNumber } : {}),
    reason: c.reason,
    status: c.status,
    created_at: formatDbTime(c.createdAt),
    ...(c.acceptedAt ? { accepted_at: formatDbTime(c.acceptedAt) } : {}),
    ...(c.acceptedBy ? { accepted_by: c.acceptedBy } : {}),
    ...(staff?.acceptedByName ? { accepted_by_name: staff.acceptedByName } : {}),
    ...(c.doneAt ? { done_at: formatDbTime(c.doneAt) } : {}),
    updated_at: formatDbTime(c.updatedAt),
  };
}

/** 18+ lines of a preorder wait for the in-person ID check before being served or paid. */
export const hasPendingAgeCheck = (o: OrderRecord) => o.items.some((i) => i.ageCheck === 'PENDING_AGE_CHECK');

/** At the table: QR sessions, orders, waiter calls and payment. */
@Injectable()
export class FloorService {
  /** Signing key for tables without a stored token; null when only the public default is configured in production. */
  private readonly qrSecret: string | null;

  constructor(
    private readonly repo: FloorRepository,
    private readonly orders: OrdersRepository,
    private readonly catalog: CatalogService,
    private readonly tableState: TableStateRepository,
    private readonly journal: VenueActivityService,
    private readonly notifications: NotificationsService,
    private readonly events: EventEmitter2,
    private readonly clock: Clock,
    config: ConfigService<Env, true>,
    private readonly payments: PaymentsService,
  ) {
    const secret = config.get('QR_SECRET', { infer: true }).trim();
    const production = config.get('APP_ENV', { infer: true }) === 'production';
    this.qrSecret = production && (!secret || secret === DEFAULT_QR_SECRET) ? null : secret;
  }

  /**
   * Scanning the table QR opens a session: a free table is a walk-in, a reserved one
   * must be the guest's own booking (it is checked in). The table becomes occupied.
   */
  async scanQr(userId: string, venueId: string, tableId: string, token: string) {
    const code = token.trim();
    if (!code) throw badRequest('invalid_qr_token');
    // A code printed before publication names the application; it stands for the venue it became.
    const venue = await this.catalog.publishedVenueOf(venueId);
    if (!venue) throw notFound('not_found');
    venueId = venue.id;
    const id = randomUUID();
    await this.repo.transaction(async (tx) => {
      const t = await this.repo.lockTable(tx, tableId);
      if (!t || t.venueId !== venueId) throw notFound('not_found');
      const signed = this.qrSecret === null ? null : { secret: this.qrSecret, venueId, tableId };
      if (!acceptsTableQr(t.qrToken, code, signed)) throw badRequest('invalid_qr_token');
      const now = this.clock.now();
      let reservationId: string | null = null;
      if (t.status === 'RESERVED') {
        if (!t.reservationId) throw conflict('table_unavailable');
        const r = await this.repo.lockReservation(tx, t.reservationId);
        if (!r || r.userId !== userId) throw forbidden();
        if (r.status !== 'CONFIRMED' && r.status !== 'CHECKED_IN') throw conflict('table_unavailable');
        reservationId = r.id;
      } else if (t.status !== 'FREE') {
        throw conflict('table_unavailable');
      } else {
        // A free table: the guest's own booking here later today is checked in early (BACKEND_TASKS №43);
        // anyone else sits as a walk-in until the next booking's release time.
        reservationId = (await this.tableState.ownBooking(tx, userId, tableId, now))?.id ?? null;
        if (!reservationId) {
          const venue = await this.catalog.publishedVenue(venueId, tx);
          if (await this.tableState.bookingDue(tx, tableId, now, venue?.releaseBeforeMin ?? 0)) throw conflict('table_reserved');
        }
      }
      // Checks the booking in and links its preorder to the session; the table shows OCCUPIED.
      await this.tableState.seat(tx, { id, venueId, tableId, userId, reservationId }, now);
      await this.tableState.refresh(tx, [tableId], now);
      if (reservationId) {
        await this.journal.record(tx, { venueId, actorId: userId, action: 'RESERVATION_SEATED', target: { type: 'reservation', id: reservationId, label: `№${t.number}` }, note: 'qr' });
      }
    });
    return presentSession((await this.repo.session(id))!);
  }

  async session(userId: string, id: string) {
    const s = await this.repo.session(id);
    if (!s) throw notFound('session_not_found');
    if (s.userId !== userId) throw forbidden();
    return presentSession(s);
  }

  /** The guest leaves: the session closes and the table is free again. */
  async closeSession(userId: string, id: string) {
    const s = await this.repo.transaction(async (tx) => {
      const s = await this.repo.lockSession(tx, id);
      if (!s) throw notFound('session_not_found');
      if (s.userId !== userId) throw forbidden();
      if (s.status !== 'ACTIVE') throw conflict('session_closed');
      const now = this.clock.now();
      const closed = await this.repo.updateSession(tx, id, { status: 'CLOSED', closedAt: now.toISOString() });
      // A seated booking stops holding its tables; the table shows its next booking, if any.
      const released = s.reservationId ? await this.tableState.releaseBookings(tx, [s.reservationId]) : [];
      await this.tableState.refresh(tx, [s.tableId, ...released], now);
      return closed;
    });
    return presentSession(s);
  }

  /** The venue of a table (for the staff access check), else 404. */
  async tableVenue(tableId: string): Promise<string> {
    const t = await this.repo.table(tableId);
    if (!t) throw notFound('not_found');
    return t.venueId;
  }

  /**
   * Staff set a table by hand (BACKEND_TASKS №54). FREE: the guests left (their session closes, a
   * seated booking stops holding the table) and it shows its next booking, if any. CLEANING: the same,
   * then it is free again after CLEANING_MINUTES. OCCUPIED: a walk-in sits down without the app;
   * refused while a waitlist guest is called to it (table_held) or a booking's guest is due
   * (table_reserved, from release_before_min before the booking).
   */
  async setTableStatus(tableId: string, status: 'FREE' | 'CLEANING' | 'OCCUPIED', actorId = ''): Promise<{ table: ReturnType<typeof presentTable>; release_by?: string }> {
    await this.repo.transaction(async (tx) => {
      const t = await this.repo.lockTable(tx, tableId);
      if (!t) throw notFound('not_found');
      const now = this.clock.now();
      if (t.status !== status) {
        await this.journal.record(tx, { venueId: t.venueId, actorId, action: 'TABLE_STATUS_CHANGED', target: { type: 'table', id: tableId, label: `№${t.number}` }, changes: [{ field: 'status', before: t.status, after: status }] });
      }
      if (status !== 'OCCUPIED') {
        const vacated = await this.tableState.vacate(tx, tableId, now);
        await this.tableState.setCleaning(tx, tableId, status === 'CLEANING' ? now : null);
        await this.tableState.refresh(tx, vacated, now);
        return;
      }
      if (await this.tableState.activeSession(tx, tableId)) return;
      if (t.status === 'RESERVED' && !t.reservationId) throw conflict('table_held');
      const venue = await this.catalog.publishedVenue(t.venueId, tx);
      if (await this.tableState.bookingDue(tx, tableId, now, venue?.releaseBeforeMin ?? 0)) throw conflict('table_reserved');
      await this.tableState.setCleaning(tx, tableId, null);
      await this.tableState.seat(tx, { venueId: t.venueId, tableId, userId: '', reservationId: null }, now);
      await this.tableState.refresh(tx, [tableId], now);
    });
    const table = presentTable((await this.repo.table(tableId))!);
    // A walk-in seated by staff learns when to free the table for its next booking.
    const walkIn = status === 'OCCUPIED' ? await this.repo.activeSessionOf(tableId) : undefined;
    return { table, ...(walkIn?.releaseBy ? { release_by: formatDbTime(walkIn.releaseBy) } : {}) };
  }

  async createOrder(userId: string, sessionId: string, items: Array<{ menu_item_id: string; qty: number }>) {
    const now = this.clock.now();
    const id = randomUUID();
    await this.repo.transaction(async (tx) => {
      const s = await this.repo.lockSession(tx, sessionId);
      if (!s) throw notFound('not_found');
      if (s.userId !== userId) throw forbidden();
      if (s.status !== 'ACTIVE') throw conflict('session_closed');
      if (!items.length) throw badRequest('invalid_items');
      const menu = new Map((await this.catalog.menuItemsByIds(items.map((i) => i.menu_item_id), tx)).map((m) => [m.id, m]));
      let total = 0;
      const lines = items.map((it) => {
        if (it.qty < 1) throw badRequest('invalid_items');
        const mi = menu.get(it.menu_item_id);
        if (!mi || mi.venueId !== s.venueId) throw notFound('not_found');
        if (mi.stopped) throw badRequest('invalid_items');
        total += mi.price * it.qty;
        return { menuItemId: mi.id, name: mi.name, qty: it.qty, price: mi.price };
      });
      await this.orders.insert(
        tx,
        {
          id,
          sessionId,
          userId,
          venueId: s.venueId,
          status: 'SUBMITTED',
          total,
          checkNumber: checkNumber(now, await this.orders.count(tx)),
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        },
        lines,
      );
    });
    return presentOrder((await this.orders.byId(id))!, now);
  }

  async myOrders(userId: string) {
    const now = this.clock.now();
    return (await this.orders.load(eq(orders.userId, userId))).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((o) => presentOrder(o, now));
  }

  async order(userId: string, id: string) {
    const o = await this.orders.byId(id);
    if (!o) throw notFound('order_not_found');
    if (o.userId !== userId) throw forbidden();
    return presentOrder(o, this.clock.now());
  }

  /**
   * In the app: through the online payment provider (BACKEND_TASKS №6) — 409 provider_unavailable while
   * only payment at the venue is connected; with a provider, a pending payment and the page to pay on,
   * and the order turns PAID on the provider's webhook. At the venue: the waiter takes it (a table order is served).
   */
  async pay(userId: string, orderId: string, rawMethod: string) {
    const now = this.clock.now();
    const o = await this.orders.byId(orderId);
    if (!o) throw notFound('order_not_found');
    if (o.userId !== userId) throw forbidden();
    if (o.status === 'CANCELLED') throw conflict('conflict');
    let payment: Awaited<ReturnType<PaymentsService['startOrderPayment']>> | undefined;
    if (o.status !== 'PAID') {
      if (hasPendingAgeCheck(o)) throw conflict('age_check_pending');
      const method = rawMethod.trim().toLowerCase();
      const patch: Partial<typeof orders.$inferInsert> = { updatedAt: now.toISOString() };
      if (['app', 'card', 'online'].includes(method)) {
        payment = await this.payments.startOrderPayment(o);
        patch.paymentMethod = 'app';
      } else if (['venue', 'cash', 'at_venue'].includes(method)) {
        patch.paymentMethod = 'venue';
        if (!o.preorder && ['SUBMITTED', 'PREPARING', 'READY'].includes(o.status)) Object.assign(patch, { status: 'SERVED' }, stageTimes(o, 'SERVED', now.toISOString()));
      } else throw badRequest('bad_request');
      await this.repo.transaction(async (tx) => {
        if (!o.checkNumber) patch.checkNumber = checkNumber(now, (await this.orders.count(tx)) - 1);
        await this.orders.update(tx, orderId, patch);
      });
    }
    const paid = presentOrder((await this.orders.byId(orderId))!, now);
    return { status: paid.status === 'PAID' ? 'paid' : 'pending', order: paid, ...(payment ? { payment } : {}) };
  }

  async callWaiter(userId: string, sessionId: string, reason: string) {
    const s = await this.repo.session(sessionId);
    if (!s) throw notFound('session_not_found');
    if (s.userId !== userId) throw forbidden();
    if (s.status !== 'ACTIVE') throw conflict('session_closed');
    if (!REASONS.includes(reason)) throw badRequest('invalid_reason');
    const now = this.clock.now().toISOString();
    const call = await this.repo.insertCall({
      id: randomUUID(),
      sessionId,
      venueId: s.venueId,
      tableId: s.tableId,
      reason,
      status: 'PENDING',
      createdAt: now,
      updatedAt: now,
    });
    this.events.emit(WAITER_CALLED, { venueId: call.venueId, callId: call.id, tableId: call.tableId, reason } satisfies WaiterCalledEvent);
    return presentCall(call);
  }

  // Staff side (callers check venue access first).

  /** Calls of a venue for the panel: open ones and those done on the day, as the filter says (BACKEND_TASKS №52). */
  async calls(venueId: string, filter?: FloorListFilter) {
    if (!(await this.catalog.publishedVenue(venueId))) throw notFound('venue_not_found');
    return (await this.repo.staffCalls(venueId, filter)).map(presentCall);
  }

  async call(id: string): Promise<WaiterCallRow> {
    const c = await this.repo.call(id);
    if (!c) throw notFound('not_found');
    return c;
  }

  private async presentStaffCall(id: string) {
    return presentCall((await this.repo.staffCall(id))!);
  }

  /** A waiter takes the call: the others see who goes to the table. */
  async acceptCall(id: string, actorId = '') {
    await this.call(id);
    const now = this.clock.now().toISOString();
    const moved = await this.repo.moveCall(id, ['PENDING'], { status: 'ACCEPTED', acceptedAt: now, acceptedBy: actorId, updatedAt: now });
    if (!moved) throw conflict('already_accepted');
    return this.presentStaffCall(id);
  }

  /** The guest was helped; a call nobody took is taken by whoever completes it. */
  async completeCall(id: string, actorId = '') {
    const c = await this.call(id);
    const now = this.clock.now().toISOString();
    const taken = c.acceptedBy ? {} : { acceptedAt: c.acceptedAt ?? now, acceptedBy: actorId };
    const moved = await this.repo.moveCall(id, ['PENDING', 'ACCEPTED'], { status: 'DONE', doneAt: now, doneBy: actorId, updatedAt: now, ...taken });
    if (!moved) throw conflict('conflict');
    return this.presentStaffCall(id);
  }

  /** Orders of a venue for the panel, with their tables (BACKEND_TASKS №52). */
  async venueOrders(venueId: string, filter: FloorListFilter = { open: true, closed: true }) {
    if (!(await this.catalog.publishedVenue(venueId))) throw notFound('not_found');
    const now = this.clock.now();
    const list = await this.orders.staffOrders(venueId, filter);
    const where = await this.orders.tablesOf(list);
    return list.map((o) => presentStaffOrder(o, now, where.get(o.id)));
  }

  private async presentForStaff(id: string) {
    const o = (await this.orders.byId(id))!;
    return presentStaffOrder(o, this.clock.now(), (await this.orders.tablesOf([o])).get(o.id));
  }

  async orderRecord(id: string): Promise<OrderRecord> {
    const o = await this.orders.byId(id);
    if (!o) throw notFound('not_found');
    return o;
  }

  /**
   * Kitchen / floor status change (BACKEND_TASKS №52): forward only (409 invalid_transition), each stage
   * stamped once; cancelled only before serving, with a reason the guest is told. 18+ preorder lines must
   * be checked before serving or payment. The same status again changes nothing.
   */
  async setOrderStatus(id: string, status: string, actorId = '', reason = '') {
    if (!isOrderStatus(status)) throw badRequest('bad_request');
    const now = this.clock.now();
    const at = now.toISOString();
    let publish: () => void = () => {};
    let moved = false;
    await this.repo.transaction(async (tx) => {
      const o = await this.orders.lock(tx, id);
      if (!o) throw notFound('not_found');
      const move = orderTransition(o.status, status);
      if (move === 'same') return;
      if (move === 'invalid') throw conflict('invalid_transition', { from: o.status, to: status });
      if ((status === 'SERVED' || status === 'PAID') && hasPendingAgeCheck(o)) throw conflict('age_check_pending');
      if (status === 'CANCELLED' && !reason) throw badRequest('reason_required');
      const patch: Partial<typeof orders.$inferInsert> = { status, updatedAt: at, ...stageTimes(o, status, at) };
      // Who served or closed it, for pay on personal sales (BACKEND_TASKS №74); the first one keeps it.
      if ((status === 'SERVED' || status === 'PAID') && actorId && !o.servedBy) patch.servedBy = actorId;
      if (status === 'PAID' && !o.paidAt) {
        patch.paidAt = at;
        if (!o.checkNumber) patch.checkNumber = checkNumber(now, (await this.orders.count(tx)) - 1);
        // The money was taken at the venue: the venue provider records the payment (BACKEND_TASKS №6).
        const payment = await this.payments.recordVenuePayment(tx, o, actorId, at);
        if (payment.provider === 'venue') patch.paymentMethod = 'venue';
      }
      if (status === 'CANCELLED') patch.cancelReason = reason;
      await this.orders.update(tx, id, patch);
      const label = o.checkNumber || id.slice(0, 8);
      await this.journal.record(tx, {
        venueId: o.venueId,
        actorId,
        action: status === 'CANCELLED' ? 'ORDER_CANCELLED' : 'ORDER_STATUS_CHANGED',
        target: { type: 'order', id, label },
        changes: [{ field: 'status', before: o.status, after: status }],
        ...(reason && status === 'CANCELLED' ? { note: reason } : {}),
      });
      if (status === 'CANCELLED' && o.userId) {
        publish = await this.notifications.notify('ORDER_CANCELLED', [o.userId], { venueId: o.venueId, orderId: id, reservationId: o.reservationId || undefined, at }, tx);
      }
      moved = true;
    });
    publish();
    const order = await this.presentForStaff(id);
    if (moved && status === 'READY') this.events.emit(ORDER_READY, { venueId: order.venue_id, orderId: id, actorId } satisfies OrderReadyEvent);
    return order;
  }
}
