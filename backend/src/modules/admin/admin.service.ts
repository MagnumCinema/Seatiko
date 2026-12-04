import { Injectable } from '@nestjs/common';
import { inArray } from 'drizzle-orm';
import { orders as ordersTable } from '../../database/schema/index.js';
import { badRequest, conflict, DomainError, notFound, unavailable } from '../../core/errors/domain-error.js';
import { Clock, formatDbTime } from '../../core/time/time.js';
import { bookingDisabledReason } from '../catalog/domain/booking-rules.js';
import { roleTitle } from '../crm/domain/workplace.js';
import { CrmService, CrmSyncError, type SyncObject } from '../crm/crm.service.js';
import { OwnerNotifier } from '../notifications/owner-notifier.js';
import { OrdersRepository } from '../orders/orders.repository.js';
import { PaymentsService, type RefundRequest } from '../payments/payments.service.js';
import { PlatformAuditService } from '../platform-audit/platform-audit.js';
import { presentOrder } from '../orders/order.presenter.js';
import { ReservationsService } from '../reservations/reservations.service.js';
import { VenueActivityService } from '../venue-activity/venue-activity.js';
import { presentAdminPerson } from '../accounts/accounts.presenter.js';
import { AdminReportsRepository } from './admin-reports.repository.js';
import type { AuditFilter, CompanyFilter, OrderFilter, PeopleFilter, ReservationFilter } from './admin-reports.repository.js';
import type { ListQuery } from './domain/list-query.js';
import { type OverviewPeriod, trend } from './domain/overview-period.js';

const EMPTY = { ru: '', en: '', ro: '' };

/** The audit keyset: the database timestamp (with microseconds) and the id of the last entry. */
export const encodeAuditCursor = (at: string, id: string) => Buffer.from(`${at}|${id}`).toString('base64url');
export function decodeAuditCursor(raw: string): { at: string; id: string } {
  const [at, id, extra] = Buffer.from(raw, 'base64url').toString().split('|');
  if (!at || !id || extra !== undefined || Number.isNaN(Date.parse(at.replace(' ', 'T').replace(/\+00$/, 'Z')))) throw badRequest('invalid_cursor');
  return { at, id };
}
type Named = { displayName: string; firstName: string; lastName: string } | null | undefined;
const nameOf = (u: Named) => u?.displayName || `${u?.firstName ?? ''} ${u?.lastName ?? ''}`.trim();

type CompanyRow = NonNullable<Awaited<ReturnType<AdminReportsRepository['company']>>>;

/** One company of the console: the application, its owner and the venue's operational state (BACKEND_TASKS №82). */
function presentCompany({ app, owner, venue, tableCount, reservationsActive }: CompanyRow) {
  const published = Boolean(app.venueId && venue);
  const reason = published
    ? bookingDisabledReason({ tableCount, bookingPaused: venue!.bookingPaused, suspendedAt: venue!.suspendedAt })
    : 'not_published';
  return {
    application_id: app.id,
    ...(app.venueId ? { venue_id: app.venueId } : {}),
    name: app.name,
    status: app.status,
    owner_email: owner?.email ?? '',
    owner_name: nameOf(owner),
    phone: app.phone,
    email: app.email,
    city_id: app.cityId,
    average_check: app.averageCheck,
    cuisine: app.cuisine,
    updated_at: formatDbTime(app.updatedAt),
    table_count: tableCount,
    reservations_active: reservationsActive,
    bookings_paused: venue?.bookingPaused ?? false,
    ...(venue?.bookingPausedReason ? { bookings_paused_reason: venue.bookingPausedReason } : {}),
    booking_disabled_reason: reason,
    ...(venue?.suspendedAt ? { suspended_at: formatDbTime(venue.suspendedAt), suspend_reason: venue.suspendReason } : {}),
    assignee_user_id: app.assigneeUserId ?? null,
    crm_object: 'Companies',
  };
}

/** The admin console beyond moderation: reports, operational switches, support actions. */
@Injectable()
export class AdminService {
  constructor(
    private readonly reports: AdminReportsRepository,
    private readonly orderRecords: OrdersRepository,
    private readonly bookings: ReservationsService,
    private readonly owners: OwnerNotifier,
    private readonly journal: VenueActivityService,
    private readonly crm: CrmService,
    private readonly clock: Clock,
    private readonly journalPlatform: PlatformAuditService,
    private readonly payments: PaymentsService,
  ) {}

  /** The snapshot, and with a period its figures next to the period before (BACKEND_TASKS №85). */
  async overview(period: OverviewPeriod | null) {
    const overview = await this.reports.overview();
    if (!period) return { overview };
    const [cur, prev] = await Promise.all([
      this.reports.periodFigures(period.start, period.until),
      this.reports.periodFigures(period.previous.start, period.previous.until),
    ]);
    const keys = Object.keys(cur) as Array<keyof typeof cur>;
    return {
      overview: {
        ...overview,
        period: { preset: period.preset, from: period.from, to: period.to, days: period.days },
        previous_period: { from: period.previous.from, to: period.previous.to },
        figures: cur,
        previous_figures: prev,
        trends: Object.fromEntries(keys.map((k) => [k, trend(cur[k], prev[k])])),
      },
    };
  }

  async people(q: ListQuery, f: PeopleFilter) {
    const { rows, total } = await this.reports.people(q, f);
    return { rows: rows.map(presentAdminPerson), total };
  }

  /**
   * Person card for the admin console (BACKEND_TASKS №80): profile, venues as owner/staff,
   * and the person's latest bookings and orders.
   */
  async person(id: string) {
    const user = await this.reports.person(id);
    if (!user) throw notFound('user_not_found');
    const [{ owned, staff }, reservationRows, orderIds] = await Promise.all([
      this.reports.personVenues(id),
      this.reports.personReservations(id),
      this.reports.personOrderIds(id),
    ]);
    const ownedVenueIds = new Set(owned.flatMap((o) => (o.venueId ? [o.venueId] : [])));
    const venues = [
      ...owned.map((o) => ({
        application_id: o.applicationId,
        ...(o.venueId ? { venue_id: o.venueId } : {}),
        name: o.name ?? EMPTY,
        relation: 'owner' as const,
        role: 'owner',
        role_title: roleTitle('owner'),
        status: o.status,
      })),
      ...staff
        .filter((s) => !ownedVenueIds.has(s.venueId))
        .map((s) => ({
          venue_id: s.venueId,
          name: s.venueName ?? EMPTY,
          relation: 'staff' as const,
          role: s.role,
          role_title: roleTitle(s.role, s.roleName ?? ''),
          status: s.status,
        })),
    ];
    const loaded = orderIds.length ? await this.orderRecords.load(inArray(ordersTable.id, orderIds)) : [];
    const byId = new Map(loaded.map((o) => [o.id, o]));
    return {
      person: presentAdminPerson(user),
      venues,
      reservations: reservationRows.map(({ r, venueName, tableNumber }) => ({
        id: r.id,
        venue_id: r.venueId,
        venue_name: venueName ?? EMPTY,
        table_id: r.tableId,
        table_number: tableNumber ?? 0,
        guests: r.guests,
        reserved_for: formatDbTime(r.reservedFor),
        status: r.status,
        ...(r.cancelledBy ? { cancelled_by: r.cancelledBy } : {}),
        created_at: formatDbTime(r.createdAt),
      })),
      orders: orderIds.flatMap((oid) => {
        const o = byId.get(oid);
        if (!o) return [];
        return [
          {
            id: o.id,
            venue_id: o.venueId,
            venue_name: o.venueName ?? EMPTY,
            status: o.status,
            total: o.total,
            paid: o.status === 'PAID',
            items_count: o.items.reduce((n, it) => n + it.qty, 0),
            created_at: formatDbTime(o.createdAt),
          },
        ];
      }),
    };
  }

  async companies(q: ListQuery, f: CompanyFilter) {
    const { rows, total } = await this.reports.companies(q, f);
    return { rows: rows.map(presentCompany), total };
  }

  /** The restaurant drawer: the company row plus today's operational figures (BACKEND_TASKS №82). */
  async company(id: string) {
    const row = await this.reports.company(id);
    if (!row) throw notFound('not_found');
    const company = presentCompany(row);
    if (!row.app.venueId || !row.venue) return company;
    const f = await this.reports.companyFigures(row.app.venueId, this.clock.now());
    return {
      ...company,
      tables_free: f.tablesFree,
      seats_total: f.seatsTotal,
      reservations_upcoming: f.reservationsUpcoming,
      reservations_30d: f.reservations30d,
      revenue_paid_30d_mdl: f.revenuePaid30d,
    };
  }

  /**
   * An admin pauses or resumes online booking of a published venue (BACKEND_TASKS №82). Pausing needs a
   * reason; both go to the venue's journal and to its owner. The owner can resume from the cabinet.
   */
  async setBookingPause(adminId: string, id: string, paused: boolean, reason: string) {
    reason = reason.trim();
    if (paused && !reason) throw badRequest('reason_required');
    const row = await this.reports.company(id);
    if (!row) throw notFound('not_found');
    const venueId = row.app.venueId;
    if (!venueId || !row.venue) throw conflict('not_published');
    let publish: () => Promise<void> = async () => {};
    await this.reports.transaction(async (tx) => {
      const v = await this.reports.lockVenue(tx, venueId);
      if (!v) throw notFound('not_found');
      if (v.bookingPaused === paused && (!paused || v.bookingPausedReason === reason)) return;
      await this.reports.setBookingPause(tx, venueId, paused, reason);
      await this.journal.record(tx, {
        venueId,
        actorId: adminId,
        action: 'RULES_UPDATED',
        target: { type: 'rules' },
        changes: [{ field: 'booking_paused', before: v.bookingPaused, after: paused }],
        note: reason,
      });
      await this.journalPlatform.record(
        { actorId: adminId, action: paused ? 'venue.booking_paused' : 'venue.booking_resumed', target: { type: 'venue', id: venueId }, before: { booking_paused: v.bookingPaused }, after: { booking_paused: paused }, note: reason },
        tx,
      );
      if (v.bookingPaused !== paused) {
        publish = await this.owners.notify(tx, paused ? 'BOOKING_PAUSED_BY_ADMIN' : 'BOOKING_RESUMED_BY_ADMIN', {
          ownerId: row.app.ownerUserId,
          applicationId: row.app.id,
          venueId,
          name: row.app.name,
          note: reason,
        });
      }
    });
    await publish();
    return this.company(id);
  }

  async reservations(q: ListQuery, f: ReservationFilter) {
    const { rows, total } = await this.reports.reservations(q, f);
    return {
      rows: rows.map(({ r, venueName, tableNumber, guest }) => ({
        id: r.id,
        venue_id: r.venueId,
        venue_name: venueName ?? EMPTY,
        table_id: r.tableId,
        table_number: tableNumber ?? 0,
        guest_id: r.userId,
        guest_name: nameOf(guest),
        guest_email: guest?.email ?? '',
        guests: r.guests,
        reserved_for: formatDbTime(r.reservedFor),
        status: r.status,
        source: r.source,
        ...(r.cancelledBy ? { cancelled_by: r.cancelledBy } : {}),
        ...(r.cancelReason ? { cancel_reason: r.cancelReason } : {}),
        ...(r.arrivalConfirmedAt ? { arrival_confirmed_at: formatDbTime(r.arrivalConfirmedAt) } : {}),
        created_at: formatDbTime(r.createdAt),
        crm_object: 'Reservations',
      })),
      total,
    };
  }

  /** Support cancels a booking (BACKEND_TASKS №83). */
  cancelReservation(adminId: string, id: string, reason: string) {
    return this.bookings.cancelBySupport(adminId, id, reason);
  }

  async orders(q: ListQuery, f: OrderFilter) {
    const { rows: ids, total } = await this.reports.orderIds(q, f);
    const loaded = ids.length ? await this.orderRecords.load(inArray(ordersTable.id, ids)) : [];
    const byId = new Map(loaded.map((o) => [o.id, o]));
    const guests = new Map((await this.reports.guests([...new Set(loaded.map((o) => o.userId))])).map((g) => [g.id, g]));
    return {
      rows: ids.flatMap((id) => {
        const o = byId.get(id);
        if (!o) return [];
        const g = guests.get(o.userId);
        return [
          {
            id: o.id,
            session_id: o.sessionId,
            user_id: o.userId,
            guest_name: nameOf(g),
            guest_email: g?.email ?? '',
            venue_id: o.venueId,
            venue_name: o.venueName ?? EMPTY,
            items: o.items.map((it) => ({
              menu_item_id: it.menuItemId,
              name: it.name,
              qty: it.qty,
              price: it.price,
              ...(it.requiresAge18 ? { requires_age_18: true } : {}),
              ...(it.containsAlcohol ? { contains_alcohol: true } : {}),
              ...(it.ageCheck ? { age_check: it.ageCheck } : {}),
            })),
            status: o.status,
            total: o.total,
            paid: o.status === 'PAID',
            created_at: formatDbTime(o.createdAt),
            updated_at: formatDbTime(o.updatedAt),
          },
        ];
      }),
      total,
    };
  }

  /**
   * One order for the payments tab (BACKEND_TASKS №81): its lines with sums, payment state, the guest,
   * the table session and the booking it belongs to. The payment comes from the payments table; it is
   * refundable only when its provider can return money (not for payment at the venue).
   */
  async order(id: string) {
    const o = await this.orderRecords.byId(id);
    if (!o) throw notFound('order_not_found');
    const [[guest], links, payment] = await Promise.all([this.reports.guests([o.userId]), this.reports.orderLinks(o), this.payments.orderPayment(o)]);
    const base = presentOrder(o, this.clock.now());
    return {
      ...base,
      items: base.items.map((it) => ({ ...it, line_total: it.price * it.qty })),
      items_count: o.items.reduce((n, it) => n + it.qty, 0),
      guest: guest ? { id: guest.id, name: nameOf(guest), email: guest.email, ...(guest.phone ? { phone: guest.phone } : {}) } : null,
      payment,
      session: links.session
        ? {
            id: links.session.s.id,
            status: links.session.s.status,
            table_id: links.session.s.tableId,
            table_number: links.session.tableNumber ?? 0,
            started_at: formatDbTime(links.session.s.startedAt),
            ...(links.session.s.closedAt ? { closed_at: formatDbTime(links.session.s.closedAt) } : {}),
          }
        : null,
      reservation: links.reservation
        ? {
            id: links.reservation.r.id,
            status: links.reservation.r.status,
            reserved_for: formatDbTime(links.reservation.r.reservedFor),
            guests: links.reservation.r.guests,
            table_number: links.reservation.tableNumber ?? 0,
          }
        : null,
    };
  }

  /** Full or partial refund through the payment's provider (BACKEND_TASKS №81); journaled as payment.refunded. */
  refundOrder(actorId: string, id: string, req: RefundRequest) {
    return this.payments.refundOrder(actorId, id, req);
  }

  /** The platform journal with a keyset cursor (BACKEND_TASKS №79). */
  async audit(f: AuditFilter, limit: number) {
    const rows = await this.reports.audit(f, limit);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      audit: page.map(({ e, actorName, actorEmail }) => ({
        id: e.id,
        actor_user_id: e.actorUserId,
        actor_role: e.actorRole,
        actor_name: actorName ?? '',
        ...(actorEmail ? { actor_email: actorEmail } : {}),
        action: e.action,
        target_type: e.targetType,
        ...(e.targetId ? { target_id: e.targetId } : {}),
        before: e.before,
        after: e.after,
        ...(e.note ? { note: e.note } : {}),
        created_at: formatDbTime(e.createdAt),
      })),
      next_cursor: rows.length > limit && last ? encodeAuditCursor(last.e.createdAt, last.e.id) : null,
    };
  }

  /** Twenty CRM status for the console, with a code and a hint for a bad API key (BACKEND_TASKS №84). */
  crmStatus(crmUrl: string) {
    if (!this.crm.enabled) return { enabled: false, healthy: false, crm_url: crmUrl };
    const s = this.crm.status();
    return {
      enabled: s.enabled,
      healthy: s.healthy,
      running: s.running,
      last_success_at: s.last_success_at ?? null,
      last_error_at: s.last_error_at ?? null,
      last_error: s.last_error ?? '',
      ...(s.last_error_code ? { last_error_code: s.last_error_code } : {}),
      ...(s.hint ? { hint: s.hint } : {}),
      failed_records: s.failed_records ?? 0,
      ...(s.failures?.length ? { failures: s.failures } : {}),
      webhook_configured: s.webhook_configured,
      last_webhook_at: s.last_webhook_at ?? null,
      crm_url: crmUrl,
      objects: ['People', 'Companies', 'Reservations'],
    };
  }

  private crmError(error: unknown): DomainError {
    if (error instanceof CrmSyncError && error.code === 'crm_token_invalid') {
      return new DomainError('crm_token_invalid', 502, { hint: this.crm.status().hint });
    }
    return new DomainError('crm_sync_failed', 502);
  }

  /** The admin's button: a full pass that sends every row again; journaled either way (BACKEND_TASKS №79). */
  async reconcile(adminId: string) {
    if (!this.crm.enabled) throw unavailable('crm_disabled');
    try {
      await this.crm.reconcile({ full: true });
    } catch (error) {
      const e = this.crmError(error);
      await this.journalPlatform.record({ actorId: adminId, action: 'crm.reconcile', target: { type: 'crm' }, after: { result: e.code } });
      throw e;
    }
    await this.journalPlatform.record({ actorId: adminId, action: 'crm.reconcile', target: { type: 'crm' }, after: { result: 'synchronized' } });
    return { status: 'synchronized' };
  }

  /** Sends one person, restaurant or booking to the CRM again (BACKEND_TASKS №84). */
  async syncOne(adminId: string, object: SyncObject, id: string) {
    if (!this.crm.enabled) throw unavailable('crm_disabled');
    const seatikoId = await this.resolveCrmObject(object, id);
    let result: Awaited<ReturnType<CrmService['syncOne']>>;
    const journal = (outcome: string) => this.journalPlatform.record({ actorId: adminId, action: 'crm.sync_object', target: { type: object, id: seatikoId }, after: { result: outcome } });
    try {
      result = await this.crm.syncOne(object, seatikoId);
    } catch (error) {
      const e = this.crmError(error);
      await journal(e.code);
      throw e;
    }
    await journal(result.twentyId ? 'synchronized' : (result.error === 'not_in_crm' ? 'not_in_crm' : 'failed'));
    if (result.twentyId) return { status: 'synchronized', object, id: seatikoId, twenty_id: result.twentyId, synced_at: result.syncedAt ?? null };
    if (result.error === 'not_in_crm') throw new DomainError('not_in_crm', 422, { object, id: seatikoId });
    throw new DomainError('crm_record_failed', 502, { object, id: seatikoId, message: result.error ?? '' });
  }

  /** The Seatiko id the CRM keys the object by (a restaurant by its application), or 404. */
  private async resolveCrmObject(object: SyncObject, id: string): Promise<string> {
    if (object === 'companies') {
      const row = await this.reports.company(id);
      if (!row) throw notFound('not_found');
      return row.app.id;
    }
    if (object === 'people') {
      if (!(await this.reports.guests([id])).length) throw notFound('not_found');
      return id;
    }
    if (!(await this.reports.reservationExists(id))) throw notFound('reservation_not_found');
    return id;
  }
}
