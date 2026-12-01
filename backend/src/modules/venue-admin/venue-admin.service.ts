import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { badRequest, forbidden, notFound } from '../../core/errors/domain-error.js';
import { randomQr } from '../../core/qr/qr-token.js';
import { Clock, formatDbTime, VENUE_TIME_ZONE } from '../../core/time/time.js';
import type { LocalizedString } from '../../database/schema/columns.js';
import { presentMenuItem, presentTable, presentVenue, sortMenu } from '../catalog/catalog.presenter.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { presentOrder } from '../orders/order.presenter.js';
import { OrdersRepository } from '../orders/orders.repository.js';
import { normalizeZone } from '../waitlist/waitlist.service.js';
import { changesOf, VenueActivityService } from '../venue-activity/venue-activity.js';
import type { Capability } from '../venue-roles/domain/role-presets.js';
import { VenueAccessService } from '../venue-access/venue-access.service.js';
import { ageRestricted, clampX, clampY, validBookingRules } from './domain/venue-rules.js';
import { DEFAULT_VISIT_MIN, encodeReservationCursor, guestPhone, type ReservationListInput } from './domain/reservation-list.js';
import { type TableRow, VenueAdminRepository } from './venue-admin.repository.js';

export type TableInput = { number: number; seats: number; x: number; y: number; zone?: string };
export type MenuInput = {
  id?: string;
  category: LocalizedString;
  name: LocalizedString;
  description: LocalizedString;
  ingredients?: LocalizedString;
  allergens?: string[];
  price: number;
  weight_g?: number;
  volume_ml?: number;
  image_url?: string;
  contains_alcohol?: boolean;
  requires_age_18?: boolean;
  tags?: string[];
  stopped?: boolean;
};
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
  visit_duration_min: number;
  max_visit_duration_min: number;
}>;

/** Owner table view: includes the QR token printed on the table. */
const ownerTable = (t: TableRow) => ({ ...presentTable(t), qr_token: t.qrToken });

/** The owner's cabinet for a published venue: floor plan, menu, QR codes, booking rules, analytics. */
@Injectable()
export class VenueAdminService {
  constructor(
    private readonly repo: VenueAdminRepository,
    private readonly access: VenueAccessService,
    private readonly catalog: CatalogService,
    private readonly orders: OrdersRepository,
    private readonly journal: VenueActivityService,
    private readonly clock: Clock,
  ) {}

  /** Owner of this venue (or of the application it came from), else 403; returns the venue id. */
  /** The venue id when the user may do any of `capabilities` there (owner, admin or a member whose role allows it, BACKEND_TASKS №20). */
  private async owned(userId: string, venueOrAppId: string, ...capabilities: Capability[]): Promise<string> {
    const venueId = await this.access.requireCapability(userId, venueOrAppId, ...capabilities);
    if (!(await this.repo.venue(venueId))) throw notFound('not_found');
    return venueId;
  }

  /** Replaces the floor plan by table number: existing tables keep id and QR, new ones get a token, seated / reserved stay. */
  async replaceTables(ownerId: string, id: string, layout: TableInput[]) {
    const venueId = await this.owned(ownerId, id, 'venue.floor_edit');
    if (!layout.length || layout.some((t) => t.number < 1 || t.seats < 1 || t.seats > 20)) throw badRequest('bad_request');
    await this.repo.transaction(async (tx) => {
      const existing = new Map((await this.repo.tablesOf(venueId, tx)).map((t) => [t.number, t]));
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
      await this.repo.dropTablesExcept(tx, venueId, layout.map((t) => t.number));
      const plan = (rows: Array<{ number: number; seats: number }>) => [...rows].sort((a, b) => a.number - b.number).map((t) => `№${t.number}:${t.seats}`).join(', ');
      const changes = changesOf({ tables: plan([...existing.values()]) }, { tables: plan(layout) });
      if (changes.length) await this.journal.record(tx, { venueId, actorId: ownerId, action: 'FLOOR_UPDATED', target: { type: 'table', label: `${layout.length}` }, changes });
    });
    const wanted = new Set(layout.map((t) => t.number));
    return (await this.repo.tablesOf(venueId)).filter((t) => wanted.has(t.number)).map(ownerTable);
  }

  /** Tables with their QR tokens; a table without one gets a random token (not derived from QR_SECRET). */
  async qr(ownerId: string, id: string) {
    const venueId = await this.owned(ownerId, id, 'venue.floor_edit', 'floor.tables');
    await this.repo.transaction(async (tx) => {
      for (const t of await this.repo.tablesOf(venueId, tx)) if (!t.qrToken) await this.repo.setQr(tx, t.id, randomQr());
    });
    return (await this.repo.tablesOf(venueId)).map(ownerTable);
  }

  /** New random tokens for every table: printed codes stop working. */
  async regenerateQr(ownerId: string, id: string) {
    const venueId = await this.owned(ownerId, id, 'venue.floor_edit');
    await this.repo.transaction(async (tx) => {
      const all = await this.repo.tablesOf(venueId, tx);
      for (const t of all) await this.repo.setQr(tx, t.id, randomQr());
      await this.journal.record(tx, { venueId, actorId: ownerId, action: 'QR_REISSUED', target: { type: 'qr', label: `${all.length}` } });
    });
    return (await this.repo.tablesOf(venueId)).map(ownerTable);
  }

  async menu(ownerId: string, id: string) {
    const venueId = await this.owned(ownerId, id, 'venue.menu_edit', 'venue.menu_stop');
    return sortMenu(await this.repo.menuOf(venueId)).map(presentMenuItem);
  }

  /** Create (no id) or replace a dish; unspecified extras keep their values; alcohol is always 18+. */
  async saveMenuItem(ownerId: string, id: string, input: MenuInput) {
    const venueId = await this.owned(ownerId, id, 'venue.menu_edit');
    const n = input.name;
    if (!(n.ru.trim() || n.en.trim() || n.ro.trim()) || input.price < 0) throw badRequest('bad_request');
    const itemId = input.id?.trim() || randomUUID();
    const cur = input.id ? await this.repo.menuItem(itemId) : undefined;
    if (cur && cur.venueId !== venueId) throw forbidden();
    const containsAlcohol = input.contains_alcohol ?? false;
    const saved = await this.repo.saveMenuItem({
      id: itemId,
      venueId,
      category: input.category,
      name: input.name,
      description: input.description,
      ingredients: input.ingredients ?? cur?.ingredients ?? null,
      allergens: input.allergens ?? cur?.allergens ?? [],
      price: input.price,
      weightG: input.weight_g !== undefined ? Math.max(0, input.weight_g) : (cur?.weightG ?? 0),
      volumeMl: input.volume_ml !== undefined ? Math.max(0, input.volume_ml) : (cur?.volumeMl ?? 0),
      imageUrl: input.image_url !== undefined ? input.image_url.trim() : (cur?.imageUrl ?? ''),
      containsAlcohol,
      requiresAge18: ageRestricted({ containsAlcohol, requiresAge18: input.requires_age_18 ?? false }),
      tags: input.tags ?? cur?.tags ?? [],
      position: cur?.position ?? 0,
      stopped: input.stopped ?? false,
    });
    const snapshot = (m: { name: { ru: string }; category: { ru: string }; price: number; stopped: boolean; containsAlcohol: boolean; requiresAge18: boolean }) => ({
      name: m.name.ru,
      category: m.category.ru,
      price: m.price,
      stopped: m.stopped,
      contains_alcohol: m.containsAlcohol,
      requires_age_18: m.requiresAge18,
    });
    const changes = cur ? changesOf(snapshot(cur), snapshot(saved)) : [];
    if (!cur || changes.length) {
      await this.journal.log({ venueId, actorId: ownerId, action: cur ? 'MENU_ITEM_UPDATED' : 'MENU_ITEM_CREATED', target: { type: 'menu_item', id: saved.id, label: saved.name.ru || saved.name.en }, changes });
    }
    return presentMenuItem(saved);
  }

  private async ownItem(venueId: string, itemId: string) {
    const item = await this.repo.menuItem(itemId);
    if (!item || item.venueId !== venueId) throw notFound('not_found');
    return item;
  }

  async deleteMenuItem(ownerId: string, id: string, itemId: string) {
    const venueId = await this.owned(ownerId, id, 'venue.menu_edit');
    const item = await this.ownItem(venueId, itemId);
    await this.repo.deleteMenuItem(itemId);
    await this.journal.log({ venueId, actorId: ownerId, action: 'MENU_ITEM_DELETED', target: { type: 'menu_item', id: itemId, label: item.name.ru || item.name.en } });
    return { ok: true };
  }

  /** Stop list: a stopped dish disappears from the guest menu. */
  async setStopped(ownerId: string, id: string, itemId: string, stopped: boolean) {
    const venueId = await this.owned(ownerId, id, 'venue.menu_stop', 'venue.menu_edit');
    const item = await this.ownItem(venueId, itemId);
    const saved = await this.repo.setStopped(itemId, stopped);
    if (item.stopped !== stopped) {
      await this.journal.log({
        venueId,
        actorId: ownerId,
        action: stopped ? 'MENU_ITEM_STOPPED' : 'MENU_ITEM_RESUMED',
        target: { type: 'menu_item', id: itemId, label: item.name.ru || item.name.en },
        changes: [{ field: 'stopped', before: item.stopped, after: stopped }],
      });
    }
    return presentMenuItem(saved);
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
      visitDurationMin: input.visit_duration_min ?? v.visitDurationMin,
      maxVisitDurationMin: input.max_visit_duration_min ?? v.maxVisitDurationMin,
    };
    if (!validBookingRules(next)) throw badRequest('bad_request');
    const allowPreorder = input.allow_preorder ?? v.allowPreorder;
    const bookingPaused = input.booking_paused ?? v.bookingPaused;
    if (venue) await this.repo.updateVenue(venueId, { ...next, allowPreorder, bookingPaused });
    else await this.repo.setApplicationRules(venueId, { ...next, allowPreorder, bookingPaused }, this.clock.now().toISOString());
    const snake = (r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).map(([k, val]) => [k.replace(/[A-Z0-9]+/g, (c) => `_${c.toLowerCase()}`), val]));
    const before = snake({ ...Object.fromEntries(Object.keys(next).map((k) => [k, v[k as keyof typeof v]])), allowPreorder: v.allowPreorder, bookingPaused: v.bookingPaused });
    const changes = changesOf(before, snake({ ...next, allowPreorder, bookingPaused }));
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
