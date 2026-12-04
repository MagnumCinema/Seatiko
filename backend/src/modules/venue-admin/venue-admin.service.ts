import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { badRequest, conflict, notFound } from '../../core/errors/domain-error.js';
import { randomQr } from '../../core/qr/qr-token.js';
import { Clock, formatDbTime, VENUE_TIME_ZONE } from '../../core/time/time.js';
import { presentTable, presentVenue } from '../catalog/catalog.presenter.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { presentOrder } from '../orders/order.presenter.js';
import { OrdersRepository } from '../orders/orders.repository.js';
import { validDepositAmount } from '../payments/domain/payment-rules.js';
import { PaymentsService } from '../payments/payments.service.js';
import { normalizeZone } from '../waitlist/waitlist.service.js';
import { changesOf, VenueActivityService } from '../venue-activity/venue-activity.js';
import type { Capability } from '../venue-roles/domain/role-presets.js';
import { VenueAccessService } from '../venue-access/venue-access.service.js';
import { qrSheetHtml, qrSheetPdf, type SheetInput, type SheetLang } from './print/qr-sheet.js';
import { clampX, clampY, validBookingRules } from './domain/venue-rules.js';
import { type floorLayoutSchema, normalizeLayout, pruneRotation, tableRotation } from './domain/floor-layout.js';
import type { z } from 'zod';
import type { DraftFloorTable, FloorLayout } from '../../database/schema/index.js';
import { DEFAULT_LAYOUT } from '../applications/domain/application-rules.js';
import { DEFAULT_VISIT_MIN, encodeReservationCursor, guestPhone, type ReservationListInput } from './domain/reservation-list.js';
import { type TableRow, type Tx, VenueAdminRepository } from './venue-admin.repository.js';

export type FloorLayoutInput = z.infer<typeof floorLayoutSchema>;
export type TableInput = { number: number; seats: number; x: number; y: number; zone?: string };
export type RulesInput = Partial<{
  booking_interval_min: number;
  hold_minutes: number;
  allow_preorder: boolean;
  /** null = back to the default. */
  preorder_lead_min: number | null;
  session_start_before_min: number;
  release_before_min: number;
  /** null = back to the default. */
  max_late_arrival_min: number | null;
  /** null = every booking confirmed at once. */
  confirm_min_guests: number | null;
  booking_paused: boolean;
  /** null = the default (10). */
  waitlist_call_min: number | null;
  booking_horizon_days: number | null;
  min_notice_min: number | null;
  min_party_size: number | null;
  max_party_size: number | null;
  turnover_buffer_min: number | null;
  free_cancel_before_min: number | null;
  /** null = default 3; 1–20. */
  no_show_limit: number | null;
  /** null = default confirm. */
  no_show_limit_action: 'off' | 'confirm' | 'block' | null;
  /** MDL a guest pays online to hold a booking; 0 = none (BACKEND_TASKS №41). */
  deposit_amount: number;
  visit_duration_min: number;
  max_visit_duration_min: number;
}>;

/** Highest table number (the editor's TABLE_NUMBER_MAX). */
const MAX_TABLE_NUMBER = 999;

/** Owner table view: includes the QR token printed on the table and its turn on the plan (№28). */
const ownerTable = (t: TableRow, layout: FloorLayout | null) => ({ ...presentTable(t), qr_token: t.qrToken, rotation: tableRotation(layout, t.number) });

/** A table of a draft floor plan, shaped as a published one (free until publication). */
const draftTable = (appId: string, t: DraftFloorTable, layout: FloorLayout | null) => ({
  id: t.id,
  venue_id: appId,
  number: t.number,
  seats: t.seats,
  status: 'FREE',
  x: t.x,
  y: t.y,
  zone: t.zone || 'hall',
  qr_token: t.qrToken,
  rotation: tableRotation(layout, t.number),
});

/** The layout in one journal line: what each zone has, which tables are turned. */
function layoutSummary(layout: FloorLayout | null): string {
  if (!layout) return '';
  const zones = Object.entries(layout.zones)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([zone, z]) => `${zone}: ${[z.bar ? 'bar' : '', z.kitchen ? 'kitchen' : '', `door ${z.entrance.side}`].filter(Boolean).join('+')}`);
  const rot = Object.keys(layout.rot ?? {});
  return [...zones, ...(rot.length ? [`90°: ${rot.map((n) => `№${n}`).join(', ')}`] : [])].join('; ');
}

/** The owner's cabinet for a published venue: floor plan, QR codes, booking rules, analytics (the menu: MenuModule). */
@Injectable()
export class VenueAdminService {
  constructor(
    private readonly repo: VenueAdminRepository,
    private readonly access: VenueAccessService,
    private readonly catalog: CatalogService,
    private readonly orders: OrdersRepository,
    private readonly journal: VenueActivityService,
    private readonly clock: Clock,
    private readonly payments: PaymentsService,
  ) {}

  /** Owner of this venue (or of the application it came from), else 403; returns the venue id. */
  /** The venue id when the user may do any of `capabilities` there (owner, admin or a member whose role allows it, BACKEND_TASKS №20). */
  private async owned(userId: string, venueOrAppId: string, ...capabilities: Capability[]): Promise<string> {
    const venueId = await this.access.requireCapability(userId, venueOrAppId, ...capabilities);
    if (!(await this.repo.venue(venueId))) throw notFound('not_found');
    return venueId;
  }

  /**
   * Where the floor plan of `id` lives: the published venue, or the application before publication
   * (its draft tables wait in the application and become the venue's on publication).
   */
  private async floorTarget(userId: string, id: string, ...capabilities: Capability[]): Promise<{ venueId: string; draft: boolean }> {
    const venueId = await this.access.requireCapability(userId, id, ...capabilities);
    if (await this.repo.venue(venueId)) return { venueId, draft: false };
    if (await this.repo.application(venueId)) return { venueId, draft: true };
    throw notFound('not_found');
  }

  /** The draft tables of an application; an empty one starts from the default plan publication would create. */
  private async draftTables(tx: Tx, appId: string) {
    const app = await this.repo.lockApplication(tx, appId);
    if (!app) throw notFound('not_found');
    if (app.floorTables.length) return { app, tables: app.floorTables };
    const tables = DEFAULT_LAYOUT.map((p, i) => ({ id: randomUUID(), number: i + 1, seats: p.seats, x: p.x, y: p.y, zone: p.zone, qrToken: randomQr() }));
    await this.repo.setApplicationFloor(tx, appId, { floorTables: tables, floorLayout: app.floorLayout }, this.now());
    return { app, tables };
  }

  private now() {
    return this.clock.now().toISOString();
  }

  /** The owner's floor plan: tables with their QR tokens and turn, and the layout around them. */
  private async floorOf(venueId: string, draft: boolean) {
    if (draft) {
      const app = (await this.repo.application(venueId))!;
      const tables = [...app.floorTables].sort((a, b) => a.number - b.number).map((t) => draftTable(venueId, t, app.floorLayout));
      return { tables, floor_layout: app.floorLayout };
    }
    const venue = (await this.repo.venue(venueId))!;
    return { tables: (await this.repo.tablesOf(venueId)).map((t) => ownerTable(t, venue.floorLayout)), floor_layout: venue.floorLayout };
  }

  /**
   * Replaces the floor plan by table number: existing tables keep id and QR, new ones get a token, seated /
   * reserved stay. `layout` (bar, kitchen, entrance, rotation — BACKEND_TASKS №28) is saved in the same
   * transaction; without it the stored layout stays, minus the rotation of tables that are gone.
   */
  async replaceTables(ownerId: string, id: string, layout: TableInput[], floorLayout?: FloorLayoutInput) {
    const { venueId, draft } = await this.floorTarget(ownerId, id, 'venue.floor_edit');
    if (!layout.length || layout.some((t) => t.number < 1 || t.number > MAX_TABLE_NUMBER || t.seats < 1 || t.seats > 20)) throw badRequest('bad_request');
    if (new Set(layout.map((t) => t.number)).size !== layout.length) throw badRequest('duplicate_table_number');
    const numbers = layout.map((t) => t.number);
    const plan = (rows: Array<{ number: number; seats: number }>) => [...rows].sort((a, b) => a.number - b.number).map((t) => `№${t.number}:${t.seats}`).join(', ');
    await this.repo.transaction(async (tx) => {
      let before: Array<{ number: number; seats: number }>;
      let beforeLayout: FloorLayout | null;
      let nextLayout: FloorLayout | null;
      if (draft) {
        const { app, tables } = await this.draftTables(tx, venueId);
        const existing = new Map(tables.map((t) => [t.number, t]));
        before = tables;
        beforeLayout = app.floorLayout;
        nextLayout = floorLayout ? normalizeLayout(floorLayout, numbers) : pruneRotation(app.floorLayout, numbers);
        const floorTables = layout.map((t) => {
          const cur = existing.get(t.number);
          return { id: cur?.id ?? randomUUID(), number: t.number, seats: t.seats, x: clampX(t.x), y: clampY(t.y), zone: normalizeZone(t.zone), qrToken: cur?.qrToken ?? randomQr() };
        });
        await this.repo.setApplicationFloor(tx, venueId, { floorTables, floorLayout: nextLayout }, this.now());
      } else {
        const venue = (await this.repo.lockVenue(tx, venueId))!;
        const existing = new Map((await this.repo.tablesOf(venueId, tx)).map((t) => [t.number, t]));
        before = [...existing.values()];
        beforeLayout = venue.floorLayout;
        await this.repo.upsertTables(
          tx,
          layout.map((t) => {
            const cur = existing.get(t.number);
            return {
              id: cur?.id ?? randomUUID(),
              venueId,
              number: t.number,
              seats: t.seats,
              status: cur?.status ?? 'FREE',
              x: clampX(t.x),
              y: clampY(t.y),
              zone: normalizeZone(t.zone),
              qrToken: cur?.qrToken ?? randomQr(),
            };
          }),
        );
        await this.repo.dropTablesExcept(tx, venueId, numbers);
        // Seated or reserved tables stay even when left out: their rotation stays with them.
        const kept = (await this.repo.tablesOf(venueId, tx)).map((t) => t.number);
        nextLayout = floorLayout ? normalizeLayout(floorLayout, kept) : pruneRotation(venue.floorLayout, kept);
        await this.repo.setFloorLayout(tx, venueId, nextLayout);
      }
      const changes = changesOf({ tables: plan(before) }, { tables: plan(layout) });
      if (JSON.stringify(beforeLayout ?? null) !== JSON.stringify(nextLayout ?? null)) changes.push({ field: 'layout', before: layoutSummary(beforeLayout), after: layoutSummary(nextLayout) });
      if (changes.length) await this.journal.record(tx, { venueId, actorId: ownerId, action: 'FLOOR_UPDATED', target: { type: 'table', label: `${layout.length}` }, changes });
    });
    const floor = await this.floorOf(venueId, draft);
    const wanted = new Set(numbers);
    return { tables: floor.tables.filter((t) => wanted.has(t.number)), floor_layout: floor.floor_layout };
  }

  /** Tables with their QR tokens (and the layout); a table without one gets a random token (not derived from QR_SECRET). */
  async qr(ownerId: string, id: string) {
    const { venueId, draft } = await this.floorTarget(ownerId, id, 'venue.floor_edit', 'floor.tables');
    await this.repo.transaction(async (tx) => {
      if (draft) {
        await this.draftTables(tx, venueId);
        return;
      }
      for (const t of await this.repo.tablesOf(venueId, tx)) if (!t.qrToken) await this.repo.setQr(tx, t.id, randomQr());
    });
    return this.floorOf(venueId, draft);
  }

  /**
   * The QR codes to print (BACKEND_TASKS №27): A4 PDF or an HTML page, six cards per page, with the floor
   * plan first when `plan`. Before publication the draft tables (codes start working once it is published).
   */
  async qrSheet(userId: string, id: string, opts: { format: 'pdf' | 'html'; lang: SheetLang; plan: boolean }) {
    const floor = await this.qr(userId, id);
    const { venueId, draft } = await this.floorTarget(userId, id, 'venue.floor_edit', 'floor.tables');
    const owner = draft ? await this.repo.application(venueId) : await this.repo.venue(venueId);
    const name = owner?.name?.[opts.lang] || owner?.name?.ru || '';
    const input: SheetInput = {
      venueName: name,
      lang: opts.lang,
      plan: opts.plan,
      layout: floor.floor_layout,
      tables: floor.tables.map((t) => ({
        number: t.number,
        seats: t.seats,
        zone: t.zone || 'hall',
        x: t.x,
        y: t.y,
        rotation: t.rotation,
        payload: `${venueId}:${t.id}:${t.qr_token}`,
      })),
    };
    const file = `qr-${opts.lang}.${opts.format}`;
    if (opts.format === 'html') return { file, type: 'text/html; charset=utf-8', body: await qrSheetHtml(input) };
    return { file, type: 'application/pdf', body: await qrSheetPdf(input) };
  }

  /** New random tokens for every table: printed codes stop working. */
  async regenerateQr(ownerId: string, id: string) {
    const { venueId, draft } = await this.floorTarget(ownerId, id, 'venue.floor_edit');
    await this.repo.transaction(async (tx) => {
      let count: number;
      if (draft) {
        const { app, tables } = await this.draftTables(tx, venueId);
        await this.repo.setApplicationFloor(tx, venueId, { floorTables: tables.map((t) => ({ ...t, qrToken: randomQr() })), floorLayout: app.floorLayout }, this.now());
        count = tables.length;
      } else {
        const all = await this.repo.tablesOf(venueId, tx);
        for (const t of all) await this.repo.setQr(tx, t.id, randomQr());
        count = all.length;
      }
      await this.journal.record(tx, { venueId, actorId: ownerId, action: 'QR_REISSUED', target: { type: 'qr', label: `${count}` } });
    });
    return this.floorOf(venueId, draft);
  }

  async updateRules(ownerId: string, id: string, input: RulesInput) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.rules_edit');
    const venue = await this.repo.venue(venueId);
    // Not published yet: the rules wait in the application (BACKEND_TASKS №37).
    const app = venue ? undefined : await this.repo.application(venueId);
    if (!venue && !app) throw notFound('not_found');
    const v = venue ?? (await this.catalog.getVenueRecord(venueId));
    const next = {
      bookingIntervalMin: input.booking_interval_min ?? v.bookingIntervalMin,
      holdMinutes: input.hold_minutes ?? v.holdMinutes,
      // undefined keeps the current value; null resets to the default.
      preorderLeadMin: input.preorder_lead_min === undefined ? v.preorderLeadMin : input.preorder_lead_min,
      sessionStartBeforeMin: input.session_start_before_min ?? v.sessionStartBeforeMin,
      releaseBeforeMin: input.release_before_min ?? v.releaseBeforeMin,
      maxLateArrivalMin: input.max_late_arrival_min === undefined ? v.maxLateArrivalMin : input.max_late_arrival_min,
      confirmMinGuests: input.confirm_min_guests === undefined ? v.confirmMinGuests : input.confirm_min_guests,
      waitlistCallMin: input.waitlist_call_min === undefined ? v.waitlistCallMin : input.waitlist_call_min,
      bookingHorizonDays: input.booking_horizon_days === undefined ? v.bookingHorizonDays : input.booking_horizon_days,
      minNoticeMin: input.min_notice_min === undefined ? v.minNoticeMin : input.min_notice_min,
      minPartySize: input.min_party_size === undefined ? v.minPartySize : input.min_party_size,
      maxPartySize: input.max_party_size === undefined ? v.maxPartySize : input.max_party_size,
      turnoverBufferMin: input.turnover_buffer_min === undefined ? v.turnoverBufferMin : input.turnover_buffer_min,
      freeCancelBeforeMin: input.free_cancel_before_min === undefined ? v.freeCancelBeforeMin : input.free_cancel_before_min,
      noShowLimit: input.no_show_limit === undefined ? v.noShowLimit : input.no_show_limit,
      noShowLimitAction: input.no_show_limit_action === undefined ? v.noShowLimitAction : input.no_show_limit_action,
      visitDurationMin: input.visit_duration_min ?? v.visitDurationMin,
      maxVisitDurationMin: input.max_visit_duration_min ?? v.maxVisitDurationMin,
    };
    if (!validBookingRules(next)) throw badRequest('bad_request');
    const allowPreorder = input.allow_preorder ?? v.allowPreorder;
    const bookingPaused = input.booking_paused ?? v.bookingPaused;
    // A deposit is charged online: it can be switched on only once an online payment provider is connected.
    const depositAmount = input.deposit_amount ?? v.depositAmount;
    if (!validDepositAmount(depositAmount)) throw badRequest('bad_request');
    if (depositAmount > 0 && depositAmount !== v.depositAmount && !this.payments.capabilities.onlinePayments) throw conflict('provider_unavailable');
    // Resuming clears an admin's pause reason (BACKEND_TASKS №82).
    if (venue) await this.repo.updateVenue(venueId, { ...next, allowPreorder, bookingPaused, depositAmount, ...(bookingPaused ? {} : { bookingPausedReason: '' }) });
    else await this.repo.setApplicationRules(venueId, { ...next, allowPreorder, bookingPaused, depositAmount }, this.clock.now().toISOString());
    const snake = (r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).map(([k, val]) => [k.replace(/[A-Z0-9]+/g, (c) => `_${c.toLowerCase()}`), val]));
    const before = snake({ ...Object.fromEntries(Object.keys(next).map((k) => [k, v[k as keyof typeof v]])), allowPreorder: v.allowPreorder, bookingPaused: v.bookingPaused, depositAmount: v.depositAmount });
    const changes = changesOf(before, snake({ ...next, allowPreorder, bookingPaused, depositAmount }));
    if (changes.length) await this.journal.log({ venueId, actorId: ownerId, action: 'RULES_UPDATED', target: { type: 'rules' }, changes });
    return presentVenue(venue ? (await this.catalog.publishedVenue(venueId))! : await this.catalog.getVenueRecord(venueId));
  }

  /** Owner (or admin) dashboard numbers. */
  async analytics(userId: string, id: string) {
    await this.access.requireCapability(userId, id, 'venue.analytics');
    const venueId = await this.repo.resolveVenueId(id);
    if (!(await this.repo.venue(venueId))) throw notFound('not_found');
    const a = await this.repo.analytics(venueId);
    return {
      venue_id: venueId,
      reservations_by_status: a.reservationsByStatus,
      free_tables: a.freeTables,
      waiter_calls_pending: a.waiterCallsPending,
      orders_by_status: a.ordersByStatus,
      total_tables: a.totalTables,
    };
  }

  /** Bookings at the owner's venues (every venue for an admin), with preorders. */
  /** Bookings of the venues the user may see bookings of (owned, or staffed with venue.reservations; all for admins). */
  /**
   * Bookings of every venue the user owns or may handle bookings at (all for admins), newest first —
   * everything the cabinet shows in one response (BACKEND_TASKS №29), with the guest's phone (№23).
   */
  async reservations(userId: string, q: ReservationListInput = {}) {
    const allowed = await this.access.venuesWith(userId, 'venue.reservations');
    const venueIds = q.venueId ? [await this.access.requireCapability(userId, q.venueId, 'venue.reservations')] : undefined;
    const rows = await this.repo.ownerReservations(allowed, {
      venueIds,
      from: q.from,
      to: q.to,
      statuses: q.statuses,
      updatedSince: q.updatedSince,
      cursor: q.cursor,
      limit: q.limit,
    });
    const page = q.limit ? rows.slice(0, q.limit) : rows;
    const preorders = await this.orders.activePreorders(page.map((x) => x.r.id));
    const now = this.clock.now();
    const last = page.at(-1);
    return {
      reservations: page.map(({ r, venueName, venueVisitMin, tableNumber, tableIds, tableNumbers, guest, noShows, lateCancels }) => {
        const po = preorders.find((o) => o.reservationId === r.id);
        const durationMin = r.durationMin || venueVisitMin || DEFAULT_VISIT_MIN;
        const phone = guestPhone(guest, new Date(formatDbTime(r.reservedFor)).getTime() + durationMin * 60_000, now.getTime());
        return {
          id: r.id,
          venue_id: r.venueId,
          venue_name: venueName ?? { ru: '', en: '', ro: '' },
          table_id: r.tableId,
          table_number: tableNumber ?? 0,
          table_ids: tableIds.length ? tableIds : [r.tableId],
          table_numbers: tableNumbers.length ? tableNumbers : tableNumber ? [tableNumber] : [],
          guest_name: guest?.displayName.trim() || `${guest?.firstName ?? ''} ${guest?.lastName ?? ''}`.trim(),
          guest_email: guest?.email ?? '',
          ...(phone ? { guest_phone: phone } : {}),
          guests: r.guests,
          reserved_for: formatDbTime(r.reservedFor),
          duration_min: durationMin,
          status: r.status,
          source: r.source,
          ...(r.notes ? { notes: r.notes } : {}),
          ...(r.status === 'PENDING' && r.pendingReason ? { pending_reason: r.pendingReason } : {}),
          ...(r.cancelledBy ? { cancelled_by: r.cancelledBy } : {}),
          ...(r.cancelReason ? { cancel_reason: r.cancelReason } : {}),
          ...(r.cancelledLate ? { cancelled_late: true } : {}),
          // How reliable the guest is (BACKEND_TASKS №41): no-shows and late cancellations over the last 180 days.
          guest_no_shows: noShows,
          guest_late_cancellations: lateCancels,
          ...(r.arrivalConfirmedAt ? { arrival_confirmed_at: formatDbTime(r.arrivalConfirmedAt) } : {}),
          ...(r.expectedArrival ? { expected_arrival: formatDbTime(r.expectedArrival) } : {}),
          // Sat down for real (QR or staff), unlike "I'm coming" (arrival_confirmed_at).
          ...(r.seatedAt ? { seated_at: formatDbTime(r.seatedAt) } : {}),
          created_at: formatDbTime(r.createdAt),
          updated_at: formatDbTime(r.updatedAt),
          ...(po ? { preorder: presentOrder(po, now) } : {}),
        };
      }),
      ...(q.limit && rows.length > q.limit && last ? { next_cursor: encodeReservationCursor(formatDbTime(last.r.reservedFor), last.r.id) } : {}),
      timezone: VENUE_TIME_ZONE,
    };
  }
}
