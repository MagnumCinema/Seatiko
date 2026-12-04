import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { badRequest, conflict, forbidden, notFound, pgCode } from '../../core/errors/domain-error.js';
import { Clock, dbDate, formatDbTime, formatTime } from '../../core/time/time.js';
import { guestPhone } from '../venue-admin/domain/reservation-list.js';
import type { Capability } from '../venue-access/venue-access.service.js';
import { CatalogService } from '../catalog/catalog.service.js';
import type { VenueRecord } from '../catalog/catalog.repository.js';
import { tableBusyAt } from '../catalog/domain/availability.js';
import { AccountsService } from '../accounts/accounts.service.js';
import { bookingDisabledReason, freeCancelBefore, frequentNoShowEffect, noShowLimit, partyLimits, turnoverBuffer, visitMinutes } from '../catalog/domain/booking-rules.js';
import { bookingTimeProblem } from '../catalog/domain/booking-time.js';
import { TableStateRepository } from '../table-state/table-state.repository.js';
import { bookingLabel, changesOf, VenueActivityService } from '../venue-activity/venue-activity.js';
import { VenueAccessService } from '../venue-access/venue-access.service.js';
import type { ActivityChange } from '../../database/schema/index.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { presentOrder } from '../orders/order.presenter.js';
import { OrdersRepository } from '../orders/orders.repository.js';
import { ReviewsService } from '../reviews/reviews.service.js';
import {
  ACTIVE_BOOKING_LOOKBACK_MS,
  bookingDuration,
  bookingSource,
  bookingWindow,
  EXPECTED_STATUSES,
  maxLateArrivalMinutes,
  needsConfirmation,
  noShowAt,
  pendingReasonFor,
  staffTookBooking,
  tstzrange,
} from './domain/rules.js';
import { PlatformAuditService } from '../platform-audit/platform-audit.js';
import { PaymentsService } from '../payments/payments.service.js';
import { presentReservation } from './reservations.presenter.js';
import { type ReservationRow, ReservationsRepository, type TableRow, type Tx } from './reservations.repository.js';

const DAY = 24 * 3600_000;
/** How long a guest may undo their own cancellation (BACKEND_TASKS №63). */
export const UNDO_CANCEL_SECONDS = 30;
/** The reason a guest reads when the venue never confirmed the booking. */
const NOT_CONFIRMED_IN_TIME = 'Ресторан не подтвердил бронь до её времени';
const ONE_ACTIVE_MESSAGE =
  'У вас уже есть активная бронь стола. Во избежание спама система разрешает одну активную бронь. Вы можете изменить её или отменить.';

export type CreateReservation = { venueId: string; tableIds: string[]; guests: number; reservedFor: Date; durationMin: number; notes: string; source?: string };
export type UpdateReservation = { tableIds: string[]; guests: number; reservedFor?: Date; notes: string };

/** The EXCLUDE constraint caught an overlap a concurrent request created. */
const overlapped = (error: unknown) => pgCode(error) === '23P01';

@Injectable()
export class ReservationsService {
  constructor(
    private readonly repo: ReservationsRepository,
    private readonly orders: OrdersRepository,
    private readonly catalog: CatalogService,
    private readonly accounts: AccountsService,
    private readonly notifications: NotificationsService,
    private readonly access: VenueAccessService,
    private readonly tableState: TableStateRepository,
    private readonly journal: VenueActivityService,
    private readonly clock: Clock,
    private readonly audit: PlatformAuditService,
    private readonly reviews: ReviewsService,
    private readonly payments: PaymentsService,
  ) {}

  /** A journal entry about a booking (BACKEND_TASKS №33), in the caller's transaction. */
  private async log(tx: Tx, r: { id: string; venueId: string; reservedFor: string | Date; guests: number }, actorId: string, action: string, extra: { changes?: ActivityChange[]; note?: string } = {}) {
    const held = await this.repo.heldTables([r.id], tx);
    const numbers = held.flatMap((h) => (h.number ? [h.number] : []));
    await this.journal.record(tx, { venueId: r.venueId, actorId, action, target: { type: 'reservation', id: r.id, label: bookingLabel(r.reservedFor, r.guests, numbers) }, ...extra });
  }

  /** 400 party_too_large (a banquet request instead) / party_too_small outside the venue's party sizes (BACKEND_TASKS №39). */
  private checkParty(venue: VenueRecord, guests: number): void {
    const { min, max } = partyLimits(venue);
    if (guests > max) throw badRequest('party_too_large', { max_party_size: max });
    if (guests < min) throw badRequest('party_too_small', { min_party_size: min });
  }

  /** 400 invalid_time unless the start fits the venue's hours, step and booking days (BACKEND_TASKS №38). */
  private checkTime(venue: VenueRecord, start: Date, durationMin: number, grid: boolean): void {
    const reason = bookingTimeProblem(venue, start, durationMin, this.clock.now(), { grid });
    if (reason) throw badRequest('invalid_time', { reason });
  }

  /**
   * Phone and walk-in bookings taken by venue staff: off-grid start times are allowed, and the
   * no-show policy does not run on the staff account (BACKEND_TASKS №41).
   */
  private async staffVenueBooking(userId: string, venueId: string, source?: string): Promise<boolean> {
    return staffTookBooking(source, Boolean(await this.access.staffActor(userId, venueId)));
  }

  private durationOf(r: ReservationRow, venue: VenueRecord | undefined): number {
    return r.durationMin > 0 ? r.durationMin : venue ? visitMinutes(venue) : 90;
  }

  /** Busy for [start, start+span)? Other bookings' windows plus the table's live state. */
  private async anyBusy(tx: Tx, venue: VenueRecord, tables: TableRow[], start: Date, durationMin: number, except = ''): Promise<boolean> {
    const now = this.clock.now();
    const blocks = (await this.repo.blocks(tx, tables.map((t) => t.id), new Date(start.getTime() - DAY), new Date(start.getTime() + DAY), except)).map((b) => ({
      tableId: b.tableId,
      from: dbDate(b.from),
      until: dbDate(b.until),
    }));
    return tables.some((t) =>
      tableBusyAt(
        {
          id: t.id,
          venueId: t.venueId,
          number: t.number,
          seats: t.seats,
          // Its own booking does not make a table busy when that booking moves.
          status: except && t.reservationId === except ? 'FREE' : t.status,
          occupiedSince: t.occupiedSince ? dbDate(t.occupiedSince) : null,
          reservedFor: t.reservedFor ? dbDate(t.reservedFor) : null,
        },
        blocks,
        start,
        durationMin * 60_000,
        now,
        visitMinutes(venue) * 60_000,
      ),
    );
  }

  async create(userId: string, input: CreateReservation) {
    const venue = await this.catalog.publishedVenue(input.venueId);
    if (!venue) throw notFound('not_found');
    const disabled = bookingDisabledReason(venue);
    if (disabled) throw conflict('venue_not_bookable', { reason: disabled });
    const tableIds = [...new Set(input.tableIds)];
    if (input.guests < 1) throw badRequest('invalid_guests');
    this.checkParty(venue, input.guests);
    const duration = bookingDuration(venue, input.durationMin);
    if (duration === undefined) throw badRequest('invalid_duration');
    const byStaff = await this.staffVenueBooking(userId, venue.id, input.source);
    this.checkTime(venue, input.reservedFor, duration, !byStaff);
    const now = this.clock.now();
    const id = randomUUID();
    // Staff PHONE / WALK_IN bookings skip the guest no-show policy (it would hit the staff account).
    let noShows = 0;
    let noShowEffect: 'none' | 'confirm' | 'block' = 'none';
    if (!byStaff) {
      noShows = (await this.accounts.reliabilityCounts(userId)).noShows;
      noShowEffect = frequentNoShowEffect(venue, noShows);
      if (noShowEffect === 'block') {
        throw conflict('frequent_no_shows', { no_shows: noShows, limit: noShowLimit(venue) });
      }
    }
    // Large parties and frequent no-shows (venue settings) wait for the venue to confirm.
    const largeParty = needsConfirmation(venue, input.guests);
    const pending = largeParty || noShowEffect === 'confirm';
    const pendingReason = pendingReasonFor({ largeParty, frequentNoShows: noShowEffect === 'confirm' });
    let publish: () => void = () => {};
    try {
      await this.repo.transaction(async (tx) => {
        if (await this.repo.hasActive(tx, userId, new Date(now.getTime() - ACTIVE_BOOKING_LOOKBACK_MS))) {
          throw conflict('active_reservation_exists', { message: ONE_ACTIVE_MESSAGE });
        }
        const tables = await this.repo.lockTables(tx, venue.id, tableIds);
        if (tables.length !== tableIds.length) throw notFound('not_found');
        if (tables.reduce((n, t) => n + t.seats, 0) < input.guests) throw badRequest('not_enough_seats');
        if (await this.anyBusy(tx, venue, tables, input.reservedFor, duration + turnoverBuffer(venue))) throw conflict('table_not_free');
        const at = input.reservedFor.toISOString();
        await this.repo.insert(
          tx,
          {
            id,
            userId,
            venueId: venue.id,
            tableId: tableIds[0],
            guests: input.guests,
            reservedFor: at,
            durationMin: duration,
            status: pending ? 'PENDING' : 'CONFIRMED',
            pendingReason: pending ? pendingReason : '',
            source: bookingSource(input.source),
            notes: input.notes,
            createdAt: now.toISOString(),
            updatedAt: now.toISOString(),
          },
          tableIds,
          tstzrange(bookingWindow(input.reservedFor, null, duration, turnoverBuffer(venue))),
        );
        await this.tableState.refresh(tx, tableIds, now);
        await this.log(tx, { id, venueId: venue.id, reservedFor: at, guests: input.guests }, userId, pending ? 'RESERVATION_REQUESTED' : 'RESERVATION_CREATED');
        if (pending) publish = await this.askToConfirm(tx, venue.id, id, at);
      });
    } catch (error) {
      if (overlapped(error)) throw conflict('table_not_free');
      throw error;
    }
    publish();
    // The deposit hook (BACKEND_TASKS №41): only with an online payment provider and a venue that asks one;
    // with payment at the venue it is always null and the booking is as before.
    const deposit = await this.payments.requestDeposit({ id, venueId: venue.id, userId }, venue.depositAmount);
    const reservation = await this.present(id);
    return deposit ? { ...reservation, deposit } : reservation;
  }

  /** Tells the venue's owners and staff that a booking waits for their confirmation. */
  private async askToConfirm(tx: Tx, venueId: string, reservationId: string, at: string): Promise<() => void> {
    const staff = await this.notifications.venueStaffRecipients(venueId, tx);
    return this.notifications.notify('RESERVATION_PENDING', staff, { venueId, reservationId, at }, tx);
  }

  /** One reservation as JSON (with held tables). */
  private async present(id: string) {
    const r = (await this.repo.byId(id))!;
    return presentReservation(r, await this.repo.heldTables([id]));
  }

  /** Locks the guest's own reservation or fails like Go (404 / 403). */
  private async own(tx: Tx, userId: string, id: string): Promise<ReservationRow> {
    const r = await this.repo.lock(tx, id);
    if (!r) throw notFound('reservation_not_found');
    if (r.userId !== userId) throw forbidden();
    return r;
  }

  async update(userId: string, id: string, input: UpdateReservation) {
    let publish: () => void = () => {};
    try {
      await this.repo.transaction(async (tx) => {
        const r = await this.own(tx, userId, id);
        if (r.status !== 'CONFIRMED' && r.status !== 'PENDING') throw conflict('invalid_status');
        if (input.guests < 1) throw badRequest('invalid_params');
        const venue = await this.catalog.publishedVenue(r.venueId, tx);
        const current = (await this.repo.heldTables([id], tx)).map((h) => h.tableId);
        const tableIds = [...new Set(input.tableIds.length ? input.tableIds : current.length ? current : [r.tableId])];
        const tables = await this.repo.lockTables(tx, r.venueId, tableIds);
        if (tables.length !== tableIds.length) throw notFound('reservation_not_found');
        if (tables.some((t) => !current.includes(t.id) && t.id !== r.tableId && t.status !== 'FREE')) throw conflict('table_not_free');
        const reservedFor = input.reservedFor ?? dbDate(r.reservedFor);
        const duration = this.durationOf(r, venue);
        // A moved booking must fit like a new one; keeping its time keeps whatever was agreed.
        if (venue && input.reservedFor && input.reservedFor.getTime() !== dbDate(r.reservedFor).getTime()) this.checkTime(venue, reservedFor, duration, true);
        if (venue && input.guests !== r.guests) this.checkParty(venue, input.guests);
        if (tables.reduce((n, t) => n + t.seats, 0) < input.guests) throw badRequest('not_enough_seats');
        const buffer = venue ? turnoverBuffer(venue) : 0;
        if (venue && (await this.anyBusy(tx, venue, tables, reservedFor, duration + buffer, id))) throw conflict('table_not_free');

        await this.repo.replaceHeld(tx, id, tableIds, tstzrange(bookingWindow(reservedFor, null, duration, buffer)), true);
        // A confirmed booking that grows to a party the venue confirms by hand, or hits the no-show rule, waits again.
        const { noShows } = await this.accounts.reliabilityCounts(userId);
        const noShowEffect = venue ? frequentNoShowEffect(venue, noShows) : 'none';
        if (noShowEffect === 'block') throw conflict('frequent_no_shows', { no_shows: noShows, limit: noShowLimit(venue!) });
        const largeParty = venue !== undefined && needsConfirmation(venue, input.guests);
        const grewToLargeParty = largeParty && !needsConfirmation(venue ?? { confirmMinGuests: null }, r.guests);
        const repend = r.status === 'CONFIRMED' && (grewToLargeParty || noShowEffect === 'confirm');
        const reason = pendingReasonFor({ largeParty, frequentNoShows: noShowEffect === 'confirm' });
        await this.repo.update(tx, id, {
          tableId: tableIds[0],
          guests: input.guests,
          reservedFor: reservedFor.toISOString(),
          ...(input.notes ? { notes: input.notes } : {}),
          ...(repend ? { status: 'PENDING', pendingReason: reason } : {}),
          updatedAt: this.clock.now().toISOString(),
        });
        await this.tableState.refresh(tx, [...current, ...tableIds], this.clock.now());
        const changes = changesOf(
          { guests: r.guests, reserved_for: dbDate(r.reservedFor).toISOString(), table_ids: current, notes: r.notes, status: r.status },
          { guests: input.guests, reserved_for: reservedFor.toISOString(), table_ids: tableIds, notes: input.notes || undefined, status: repend ? 'PENDING' : undefined },
        );
        if (changes.length) await this.log(tx, { ...r, guests: input.guests, reservedFor }, userId, 'RESERVATION_UPDATED', { changes });
        if (repend) publish = await this.askToConfirm(tx, r.venueId, id, reservedFor.toISOString());
      });
    } catch (error) {
      if (overlapped(error)) throw conflict('table_not_free');
      throw error;
    }
    publish();
    return this.present(id);
  }

  /** "I'm coming": checks the guest in, optionally announcing a late arrival within the venue limit. */
  async confirmArrival(userId: string, id: string, expectedArrival?: Date) {
    const publish: Array<() => void> = [];
    try {
      await this.repo.transaction(async (tx) => {
        const r = await this.own(tx, userId, id);
        if (r.status !== 'CONFIRMED') throw conflict('invalid_status');
        const venue = await this.catalog.publishedVenue(r.venueId, tx);
        const reservedFor = dbDate(r.reservedFor);
        if (expectedArrival && venue && expectedArrival.getTime() > reservedFor.getTime() + maxLateArrivalMinutes(venue) * 60_000) {
          throw conflict('invalid_status');
        }
        const now = this.clock.now();
        if (expectedArrival) await this.repo.setWindow(tx, id, tstzrange(bookingWindow(reservedFor, expectedArrival, this.durationOf(r, venue), venue ? turnoverBuffer(venue) : 0)));
        await this.repo.update(tx, id, {
          ...(expectedArrival ? { expectedArrival: expectedArrival.toISOString() } : {}),
          arrivalConfirmedAt: now.toISOString(),
          status: 'CHECKED_IN',
          updatedAt: now.toISOString(),
        });
        await this.log(tx, r, userId, 'RESERVATION_ARRIVAL_CONFIRMED', expectedArrival ? { changes: [{ field: 'expected_arrival', before: r.expectedArrival ? dbDate(r.expectedArrival).toISOString() : null, after: expectedArrival.toISOString() }] } : {});
        // Guests sitting at its tables without a booking may stay until the announced arrival (APP_LOGIC §5.3).
        const extended = await this.tableState.refresh(tx, await this.tableState.tablesOf(tx, id), now);
        for (const w of extended) publish.push(await this.notifications.notify('TABLE_RELEASE_EXTENDED', [w.userId], { venueId: w.venueId, at: w.releaseBy }, tx));
      });
      for (const p of publish) p();
    } catch (error) {
      if (overlapped(error)) throw conflict('invalid_status');
      throw error;
    }
    return this.present(id);
  }

  async cancel(userId: string, id: string) {
    const publish: Array<() => void> = [];
    await this.repo.transaction(async (tx) => {
      const r = await this.own(tx, userId, id);
      if (r.status === 'CANCELLED' || r.status === 'CHECKED_IN') throw conflict('invalid_status');
      const now = this.clock.now();
      // Later than the venue's free cancellation time (BACKEND_TASKS №41); a booking the venue never confirmed is never late.
      const venue = await this.catalog.publishedVenue(r.venueId, tx);
      const late = r.status !== 'PENDING' && venue !== undefined && now.getTime() > dbDate(r.reservedFor).getTime() - freeCancelBefore(venue) * 60_000;
      await this.repo.update(tx, id, { status: 'CANCELLED', cancelledBy: 'guest', cancelledLate: late, statusBeforeCancel: r.status, updatedAt: now.toISOString() });
      await this.log(tx, r, userId, 'RESERVATION_CANCELLED', { changes: [{ field: 'status', before: r.status, after: 'CANCELLED' }], ...(late ? { note: 'late' } : {}) });
      await this.tableState.refresh(tx, await this.tableState.releaseBookings(tx, [id]), now);
      publish.push(...(await this.cancelPreorder(tx, r, now.toISOString())));
    });
    for (const p of publish) p();
    // "Undo" is open this long (BACKEND_TASKS №63): POST /reservations/:id/restore.
    const undoUntil = new Date(this.clock.now().getTime() + UNDO_CANCEL_SECONDS * 1000);
    return { ...(await this.present(id)), undo_until: formatTime(undoUntil) };
  }

  /**
   * "Undo" right after the guest cancelled (BACKEND_TASKS №63): within UNDO_CANCEL_SECONDS the booking
   * comes back with its status, tables and the preorder that cancellation stopped, if its tables and
   * time are still free (409 slot_taken otherwise; 409 undo_expired after the window).
   */
  async restore(userId: string, id: string) {
    const publish: Array<() => void> = [];
    try {
      await this.repo.transaction(async (tx) => {
        const r = await this.own(tx, userId, id);
        const now = this.clock.now();
        if (r.status !== 'CANCELLED' || r.cancelledBy !== 'guest' || !r.statusBeforeCancel) throw conflict('invalid_status');
        if (now.getTime() - dbDate(r.updatedAt).getTime() > UNDO_CANCEL_SECONDS * 1000) throw conflict('undo_expired');
        if (await this.repo.hasActive(tx, userId, new Date(now.getTime() - ACTIVE_BOOKING_LOOKBACK_MS))) {
          throw conflict('active_reservation_exists', { message: ONE_ACTIVE_MESSAGE });
        }
        await this.repo.reactivate(tx, id);
        await this.repo.update(tx, id, { status: r.statusBeforeCancel, cancelledBy: '', cancelledLate: false, statusBeforeCancel: '', updatedAt: now.toISOString() });
        await this.log(tx, r, userId, 'RESERVATION_RESTORED', { changes: [{ field: 'status', before: 'CANCELLED', after: r.statusBeforeCancel }] });
        await this.tableState.refresh(tx, await this.tableState.tablesOf(tx, id), now);
        // The preorder this cancellation stopped goes back to the kitchen queue.
        const o = await this.orders.cancelledWith(r.id, r.updatedAt, tx);
        if (o) {
          await this.orders.update(tx, o.id, { status: 'SUBMITTED', cancelledAt: null, updatedAt: now.toISOString() });
          const staff = await this.notifications.venueStaffRecipients(o.venueId, tx);
          publish.push(await this.notifications.notify('PREORDER_UPDATED', staff, { venueId: o.venueId, reservationId: r.id, orderId: o.id, at: r.reservedFor }, tx));
        }
      });
    } catch (error) {
      if (overlapped(error)) throw conflict('slot_taken');
      throw error;
    }
    for (const p of publish) p();
    return this.present(id);
  }

  /** Cancels the booking's preorder that the kitchen has not started, and tells the staff. */
  async cancelPreorder(tx: Tx, r: ReservationRow, now: string): Promise<Array<() => void>> {
    const o = await this.orders.activePreorder(r.id, tx);
    if (!o || (o.status !== 'SUBMITTED' && o.status !== 'DRAFT')) return [];
    await this.orders.update(tx, o.id, { status: 'CANCELLED', cancelledAt: now, updatedAt: now });
    const staff = await this.notifications.venueStaffRecipients(o.venueId, tx);
    return [await this.notifications.notify('PREORDER_CANCELLED', staff, { venueId: o.venueId, reservationId: r.id, orderId: o.id, at: r.reservedFor }, tx)];
  }

  async remove(userId: string, id: string) {
    const publish: Array<() => void> = [];
    await this.repo.transaction(async (tx) => {
      const r = await this.own(tx, userId, id);
      publish.push(...(await this.forget(tx, r)));
    });
    for (const p of publish) p();
    return { status: 'deleted' };
  }

  /** Deletes a booking: its unstarted preorder is cancelled (staff are told) and its tables show the next booking. */
  private async forget(tx: Tx, r: ReservationRow): Promise<Array<() => void>> {
    const now = this.clock.now();
    const publish = await this.cancelPreorder(tx, r, now.toISOString());
    const held = await this.tableState.tablesOf(tx, r.id);
    await this.repo.delete(tx, r.id);
    await this.tableState.refresh(tx, held, now);
    return publish;
  }

  /** Deletes finished bookings: cancelled, no-show, or over 2 h ago (an upcoming "I'm coming" booking is not history). */
  async clearHistory(userId: string) {
    const publish: Array<() => void> = [];
    const cleared = await this.repo.transaction(async (tx) => {
      const ids = await this.repo.historyIds(tx, userId, new Date(this.clock.now().getTime() - 2 * 3600_000));
      for (const id of ids) {
        const r = await this.repo.lock(tx, id);
        if (r) publish.push(...(await this.forget(tx, r)));
      }
      return ids.length;
    });
    for (const p of publish) p();
    return { cleared };
  }

  // ---- The venue's actions on a booking (BACKEND_TASKS №22): its owner or an admin. ----

  /**
   * Locks a booking of a venue whose bookings the user manages (owner, admin, or a member with
   * venue.reservations — or, for arrival and no-show at the staff panel, floor.tables), else 404 / 403.
   */
  private async managed(tx: Tx, userId: string, id: string, capabilities: Capability[] = ['venue.reservations']): Promise<ReservationRow> {
    const r = await this.repo.lock(tx, id);
    if (!r) throw notFound('reservation_not_found');
    await this.access.requireCapability(userId, r.venueId, ...capabilities);
    return r;
  }

  /** A booking whose guest is expected and has not sat down yet, else 409 invalid_status. */
  private async expected(tx: Tx, r: ReservationRow): Promise<void> {
    if (!EXPECTED_STATUSES.includes(r.status) || (await this.tableState.seatedFor(tx, r.id))) throw conflict('invalid_status');
  }

  /** The venue cancels a booking with a reason the guest sees; its tables and unstarted preorder are released. */
  async cancelByVenue(userId: string, id: string, reason: string) {
    const publish: Array<() => void> = [];
    await this.repo.transaction(async (tx) => {
      const r = await this.managed(tx, userId, id);
      await this.expected(tx, r);
      const now = this.clock.now();
      await this.repo.update(tx, id, { status: 'CANCELLED', cancelledBy: 'venue', cancelReason: reason, updatedAt: now.toISOString() });
      await this.log(tx, r, userId, 'RESERVATION_CANCELLED', { changes: [{ field: 'status', before: r.status, after: 'CANCELLED' }], note: reason });
      await this.tableState.refresh(tx, await this.tableState.releaseBookings(tx, [id]), now);
      publish.push(...(await this.cancelPreorder(tx, r, now.toISOString())));
      publish.push(await this.notifications.notify('RESERVATION_CANCELLED', [r.userId], { venueId: r.venueId, reservationId: id, at: r.reservedFor }, tx));
    });
    for (const p of publish) p();
    return this.present(id);
  }

  /**
   * Seatiko support cancels a booking with a reason (BACKEND_TASKS №83): the same effect as the venue's
   * cancellation (tables and the unstarted preorder released, the venue's journal, the guest notified),
   * marked `cancelled_by: support`. Only a booking whose guest is still expected: 409 invalid_status for
   * one cancelled, a no-show or a guest already seated. Admins only (the controller checks the role).
   */
  async cancelBySupport(adminId: string, id: string, reason: string) {
    const publish: Array<() => void> = [];
    await this.repo.transaction(async (tx) => {
      const r = await this.repo.lock(tx, id);
      if (!r) throw notFound('reservation_not_found');
      await this.expected(tx, r);
      const now = this.clock.now();
      await this.repo.update(tx, id, { status: 'CANCELLED', cancelledBy: 'support', cancelReason: reason, updatedAt: now.toISOString() });
      await this.log(tx, r, adminId, 'RESERVATION_CANCELLED', { changes: [{ field: 'status', before: r.status, after: 'CANCELLED' }], note: reason });
      await this.tableState.refresh(tx, await this.tableState.releaseBookings(tx, [id]), now);
      publish.push(...(await this.cancelPreorder(tx, r, now.toISOString())));
      publish.push(await this.notifications.notify('RESERVATION_CANCELLED', [r.userId], { venueId: r.venueId, reservationId: id, at: r.reservedFor, note: reason }, tx));
      await this.audit.record({ actorId: adminId, action: 'reservation.cancelled', target: { type: 'reservation', id }, before: { status: r.status }, after: { status: 'CANCELLED', cancelled_by: 'support' }, note: reason }, tx);
    });
    for (const p of publish) p();
    return this.present(id);
  }

  /** The venue confirms a booking that waited for it (PENDING → CONFIRMED); the guest is told. */
  async confirmByVenue(userId: string, id: string) {
    let publish: () => void = () => {};
    await this.repo.transaction(async (tx) => {
      const r = await this.managed(tx, userId, id);
      if (r.status !== 'PENDING') throw conflict('invalid_status');
      await this.repo.update(tx, id, { status: 'CONFIRMED', pendingReason: '', updatedAt: this.clock.now().toISOString() });
      await this.log(tx, r, userId, 'RESERVATION_CONFIRMED', { changes: [{ field: 'status', before: 'PENDING', after: 'CONFIRMED' }] });
      publish = await this.notifications.notify('RESERVATION_CONFIRMED', [r.userId], { venueId: r.venueId, reservationId: id, at: r.reservedFor }, tx);
    });
    publish();
    return this.present(id);
  }

  /** The venue declines a booking that waited for it, with a reason the guest sees; its tables are released. */
  async declineByVenue(userId: string, id: string, reason: string) {
    let publish: () => void = () => {};
    await this.repo.transaction(async (tx) => {
      const r = await this.managed(tx, userId, id);
      if (r.status !== 'PENDING') throw conflict('invalid_status');
      publish = await this.decline(tx, r, 'venue', reason, this.clock.now(), userId);
    });
    publish();
    return this.present(id);
  }

  private async decline(tx: Tx, r: ReservationRow, by: 'venue' | 'system', reason: string, now: Date, actorId = ''): Promise<() => void> {
    await this.repo.update(tx, r.id, { status: 'CANCELLED', cancelledBy: by, cancelReason: reason, updatedAt: now.toISOString() });
    await this.log(tx, r, actorId, 'RESERVATION_DECLINED', { changes: [{ field: 'status', before: 'PENDING', after: 'CANCELLED' }], note: reason });
    await this.tableState.refresh(tx, await this.tableState.releaseBookings(tx, [r.id]), now);
    return this.notifications.notify('RESERVATION_DECLINED', [r.userId], { venueId: r.venueId, reservationId: r.id, at: r.reservedFor }, tx);
  }

  /** The guest came without scanning the QR: the staff seat them at the booking's tables. */
  async seatByVenue(userId: string, id: string, capabilities?: Capability[]) {
    await this.repo.transaction(async (tx) => {
      const r = await this.managed(tx, userId, id, capabilities);
      await this.expected(tx, r);
      const now = this.clock.now();
      const start = dbDate(r.reservedFor).getTime();
      // From 3 h before the booking time until its window is over.
      if (now.getTime() < start - 3 * 3600_000) throw conflict('too_early');
      const venue = await this.catalog.publishedVenue(r.venueId, tx);
      if (now.getTime() > start + this.durationOf(r, venue) * 60_000) throw conflict('invalid_status');
      const held = await this.tableState.tablesOf(tx, id);
      const tableIds = held.length ? held : [r.tableId];
      for (const t of tableIds) if (await this.tableState.activeSession(tx, t)) throw conflict('table_occupied');
      // One session at the main table; the booking's other tables count as occupied with it.
      await this.tableState.seat(tx, { venueId: r.venueId, tableId: r.tableId, userId: r.userId, reservationId: id }, now);
      await this.log(tx, r, userId, 'RESERVATION_SEATED', { changes: [{ field: 'status', before: r.status, after: 'CHECKED_IN' }] });
      await this.tableState.refresh(tx, tableIds, now);
    });
    return this.present(id);
  }

  /** The guest did not come: from the booking time on, the venue marks a no-show and frees the tables. */
  async noShowByVenue(userId: string, id: string, capabilities?: Capability[]) {
    const publish: Array<() => void> = [];
    await this.repo.transaction(async (tx) => {
      const r = await this.managed(tx, userId, id, capabilities);
      await this.expected(tx, r);
      const now = this.clock.now();
      if (now < dbDate(r.reservedFor)) throw conflict('too_early');
      publish.push(await this.markNoShow(tx, r, now, userId));
    });
    for (const p of publish) p();
    return this.present(id);
  }

  private async markNoShow(tx: Tx, r: ReservationRow, now: Date, actorId = ''): Promise<() => void> {
    await this.repo.update(tx, r.id, { status: 'NO_SHOW', updatedAt: now.toISOString() });
    await this.log(tx, r, actorId, 'RESERVATION_NO_SHOW', { changes: [{ field: 'status', before: r.status, after: 'NO_SHOW' }] });
    await this.tableState.refresh(tx, await this.tableState.releaseBookings(tx, [r.id]), now);
    return this.notifications.notify('RESERVATION_NO_SHOW', [r.userId], { venueId: r.venueId, reservationId: r.id, at: r.reservedFor }, tx);
  }

  /**
   * Automatic no-show (the job, every minute): expected bookings nobody sat down for, past the hold
   * (or the announced late arrival, within the venue limit). Each booking is claimed under its row
   * lock, so several instances never mark one twice. Returns how many were marked.
   */
  async sweepNoShows(): Promise<number> {
    const now = this.clock.now();
    const candidates = await this.repo.unseatedSince(new Date(now.getTime() - 24 * 3600_000), now);
    let marked = 0;
    for (const c of candidates) {
      // A booking still waiting for confirmation at its time is withdrawn, not a no-show.
      const pending = c.r.status === 'PENDING';
      if (!pending && now <= noShowAt(dbDate(c.r.reservedFor), c.r.expectedArrival ? dbDate(c.r.expectedArrival) : null, c.venue)) continue;
      const publish = await this.repo.transaction(async (tx) => {
        const r = await this.repo.lock(tx, c.r.id);
        if (!r || !EXPECTED_STATUSES.includes(r.status) || (await this.tableState.seatedFor(tx, r.id))) return undefined;
        if (r.status === 'PENDING') return this.decline(tx, r, 'system', NOT_CONFIRMED_IN_TIME, now);
        return this.markNoShow(tx, r, now);
      });
      if (publish) {
        publish();
        marked++;
      }
    }
    return marked;
  }

  /** The guest's bookings, newest first, with venue names, table numbers, preorders and own reviews. */
  async list(userId: string) {
    const rows = await this.repo.byUser(userId);
    const ids = rows.map((r) => r.id);
    const [held, preorders, reviews] = await Promise.all([
      this.repo.heldTables(ids),
      this.orders.activePreorders(ids),
      this.reviews.forReservations(ids),
    ]);
    const now = this.clock.now();
    return rows.map((r) => {
      const po = preorders.find((o) => o.reservationId === r.id);
      return presentReservation(r, held, {
        venueName: r.venueName,
        preorder: po ? presentOrder(po, now) : undefined,
        review: reviews.get(r.id),
      });
    });
  }

  /**
   * Staff view of a venue's bookings (BACKEND_TASKS №53): starting on one venue day when asked, with
   * preorders, the guest's name, when they sat down, and — to those who handle bookings (№23) — the phone.
   */
  async forVenue(venueId: string, q: { from?: Date; to?: Date; updatedSince?: Date; withPhone?: boolean } = {}) {
    const venue = await this.catalog.publishedVenue(venueId);
    if (!venue) throw notFound('not_found');
    const rows = await this.repo.forStaff(venueId, q);
    const ids = rows.map((x) => x.r.id);
    const [held, preorders] = await Promise.all([this.repo.heldTables(ids), this.orders.activePreorders(ids)]);
    const now = this.clock.now();
    return rows.map(({ r, guest }) => {
      const po = preorders.find((o) => o.reservationId === r.id);
      const ends = dbDate(r.reservedFor).getTime() + this.durationOf(r, venue) * 60_000;
      const phone = q.withPhone ? guestPhone(guest, ends, now.getTime()) : '';
      const name = guest && !guest.deletedAt ? guest.displayName.trim() || `${guest.firstName} ${guest.lastName}`.trim() : '';
      return {
        ...presentReservation(r, held, { preorder: po ? presentOrder(po, now) : undefined }),
        guest_name: name,
        ...(phone ? { guest_phone: phone } : {}),
        ...(r.seatedAt ? { seated_at: formatDbTime(r.seatedAt) } : {}),
      };
    });
  }

  async byId(id: string): Promise<ReservationRow | undefined> {
    return this.repo.byId(id);
  }
}

