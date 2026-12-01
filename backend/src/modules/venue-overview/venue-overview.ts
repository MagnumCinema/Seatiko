// GET /restaurant/venues/:id/today — the venue's day for the cabinet overview in one call (BACKEND_TASKS №35),
// instead of the ten requests the overview makes now.
import { Controller, Get, Injectable, Module, Param, Query } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, count, desc, eq, gte, inArray, lt, or, sql } from 'drizzle-orm';
import { type AuthUser, CurrentUser, Roles } from '../../core/auth/auth.decorators.js';
import { badRequest } from '../../core/errors/domain-error.js';
import { Clock, formatDbTime, VENUE_TIME_ZONE, venueLocalParts, venueLocalTime } from '../../core/time/time.js';
import type { Database } from '../../database/database.module.js';
import {
  applications,
  menuItems,
  orders,
  profileChangeRequests,
  reservations,
  staffMembers,
  tables,
  users,
  venueRoles,
  venues,
  waiterCalls,
  workShifts,
} from '../../database/schema/index.js';
import { VenueAccessService } from '../venue-access/venue-access.service.js';
import { addDays, dayDiff, shiftHours } from '../staff-team/domain/shift-rules.js';
import { type DayBooking, floorNow, totals } from './domain/day-summary.js';
import { byDay, byHour, bySource, byWeekday, change, leadTime, type ReportBooking, returningGuests, summarize } from './domain/period-report.js';

const DEFAULT_HOLD_MIN = 15;
const DEFAULT_VISIT_MIN = 90;
/** Orders being worked on at the venue (not drafts, not paid or cancelled). */
const ACTIVE_ORDERS = ['SUBMITTED', 'PREPARING', 'READY', 'SERVED'];

const dayKey = (d: Date) => {
  const p = venueLocalParts(d);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
};

@Injectable()
export class VenueOverviewRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async venue(id: string) {
    const [row] = await this.db.select({ id: venues.id, holdMinutes: venues.holdMinutes, visitDurationMin: venues.visitDurationMin }).from(venues).where(eq(venues.id, id));
    return row;
  }

  async application(venueOrAppId: string) {
    const [row] = await this.db.select({ id: applications.id, venueId: applications.venueId }).from(applications).where(or(eq(applications.id, venueOrAppId), eq(applications.venueId, venueOrAppId)));
    return row;
  }

  /** Bookings of the venue that start in [from, to). */
  bookings(venueId: string, from: Date, to: Date) {
    return this.db
      .select({
        r: reservations,
        guest: { displayName: users.displayName, firstName: users.firstName, lastName: users.lastName },
        tableNumbers: sql<number[]>`(select coalesce(array_agg(t2.number order by rt.position), '{}') from reservation_tables rt join tables t2 on t2.id = rt.table_id where rt.reservation_id = ${reservations.id})`,
        hasPreorder: sql<boolean>`exists (select 1 from orders o where o.preorder and o.reservation_id = ${reservations.id} and o.status <> 'CANCELLED')`,
      })
      .from(reservations)
      .leftJoin(users, eq(users.id, reservations.userId))
      .where(and(eq(reservations.venueId, venueId), gte(reservations.reservedFor, from.toISOString()), lt(reservations.reservedFor, to.toISOString())))
      .orderBy(asc(reservations.reservedFor));
  }

  tableStates(venueId: string) {
    return this.db.select({ status: tables.status, n: count(), seats: sql<number>`coalesce(sum(${tables.seats}), 0)::int` }).from(tables).where(eq(tables.venueId, venueId)).groupBy(tables.status);
  }

  shiftsFrom(venueIds: string[], fromDay: string) {
    return this.db
      .select()
      .from(workShifts)
      .where(and(inArray(workShifts.venueId, venueIds), gte(workShifts.date, fromDay)))
      .orderBy(asc(workShifts.date), asc(workShifts.startTime));
  }

  scheduleRoles(venueIds: string[]) {
    return this.db.select({ key: venueRoles.key }).from(venueRoles).where(and(inArray(venueRoles.venueId, venueIds), eq(venueRoles.inSchedule, true))).orderBy(asc(venueRoles.position));
  }

  async menu(venueId: string) {
    const [row] = await this.db
      .select({ dishes: count(), stopped: sql<number>`count(*) filter (where ${menuItems.stopped})::int` })
      .from(menuItems)
      .where(eq(menuItems.venueId, venueId));
    return row ?? { dishes: 0, stopped: 0 };
  }

  staff(venueIds: string[]) {
    return this.db.select({ status: staffMembers.status, n: count() }).from(staffMembers).where(inArray(staffMembers.venueId, venueIds)).groupBy(staffMembers.status);
  }

  async live(venueId: string) {
    const [calls] = await this.db.select({ n: count() }).from(waiterCalls).where(and(eq(waiterCalls.venueId, venueId), eq(waiterCalls.status, 'PENDING')));
    const [active] = await this.db
      .select({ n: count() })
      .from(orders)
      .where(and(eq(orders.venueId, venueId), eq(orders.preorder, false), inArray(orders.status, ACTIVE_ORDERS)));
    return { calls: calls?.n ?? 0, orders: active?.n ?? 0 };
  }

  /** Bookings of the venue that start in [from, to), as the reports read them. */
  reportBookings(venueId: string, from: Date, to: Date) {
    return this.db
      .select({ userId: reservations.userId, reservedFor: reservations.reservedFor, status: reservations.status, guests: reservations.guests, source: reservations.source, createdAt: reservations.createdAt })
      .from(reservations)
      .where(and(eq(reservations.venueId, venueId), gte(reservations.reservedFor, from.toISOString()), lt(reservations.reservedFor, to.toISOString())));
  }

  /** Earlier bookings of these guests at the venue (for "returning guests"). */
  history(venueId: string, userIds: string[], before: Date) {
    if (!userIds.length) return Promise.resolve([]);
    return this.db
      .select({ userId: reservations.userId, reservedFor: reservations.reservedFor, status: reservations.status, guests: reservations.guests, source: reservations.source, createdAt: reservations.createdAt })
      .from(reservations)
      .where(and(eq(reservations.venueId, venueId), inArray(reservations.userId, userIds), lt(reservations.reservedFor, before.toISOString())));
  }

  /** Paid orders (table orders and preorders) paid in [from, to). */
  async revenue(venueId: string, from: Date, to: Date) {
    const paidAt = sql`coalesce(${orders.paidAt}, ${orders.updatedAt})`;
    const [row] = await this.db
      .select({
        total: sql<number>`coalesce(sum(${orders.total}), 0)::int`,
        orders: count(),
        preorders: sql<number>`coalesce(sum(${orders.total}) filter (where ${orders.preorder}), 0)::int`,
      })
      .from(orders)
      .where(and(eq(orders.venueId, venueId), eq(orders.status, 'PAID'), sql`${paidAt} >= ${from.toISOString()}`, sql`${paidAt} < ${to.toISOString()}`));
    return row ?? { total: 0, orders: 0, preorders: 0 };
  }

  shiftsBetween(venueIds: string[], fromDay: string, toDay: string) {
    return this.db
      .select()
      .from(workShifts)
      .where(and(inArray(workShifts.venueId, venueIds), gte(workShifts.date, fromDay), sql`${workShifts.date} <= ${toDay}`));
  }

  async lastChangeRequest(applicationId: string) {
    const [row] = await this.db
      .select({ id: profileChangeRequests.id, status: profileChangeRequests.status, note: profileChangeRequests.note, createdAt: profileChangeRequests.createdAt })
      .from(profileChangeRequests)
      .where(eq(profileChangeRequests.applicationId, applicationId))
      .orderBy(desc(profileChangeRequests.createdAt))
      .limit(1);
    return row;
  }
}

@Injectable()
export class VenueOverviewService {
  constructor(
    private readonly repo: VenueOverviewRepository,
    private readonly access: VenueAccessService,
    private readonly clock: Clock,
  ) {}

  async today(userId: string, id: string) {
    const venueId = await this.access.requireCapability(userId, id, 'venue.analytics', 'venue.reservations');
    const [venue, app] = await Promise.all([this.repo.venue(venueId), this.repo.application(venueId)]);
    // Staff, shifts and roles of a venue published from an application may still point at the application id.
    const ids = [...new Set([venueId, app?.id, app?.venueId].filter((x): x is string => Boolean(x)))];
    const now = this.clock.now();
    const p = venueLocalParts(now);
    const todayStart = venueLocalTime(p.year, p.month, p.day, 0);
    const tomorrowStart = venueLocalTime(p.year, p.month, p.day + 1, 0);
    const dayAfterStart = venueLocalTime(p.year, p.month, p.day + 2, 0);
    const today = dayKey(now);
    const holdMin = venue?.holdMinutes || DEFAULT_HOLD_MIN;
    const visitMin = venue?.visitDurationMin || DEFAULT_VISIT_MIN;

    const [rows, tableStates, shifts, roles, menu, staff, live, change] = await Promise.all([
      venue ? this.repo.bookings(venueId, todayStart, dayAfterStart) : Promise.resolve([]),
      venue ? this.repo.tableStates(venueId) : Promise.resolve([]),
      this.repo.shiftsFrom(ids, today),
      this.repo.scheduleRoles(ids),
      this.repo.menu(venueId),
      this.repo.staff(ids),
      venue ? this.repo.live(venueId) : Promise.resolve({ calls: 0, orders: 0 }),
      app ? this.repo.lastChangeRequest(app.id) : Promise.resolve(undefined),
    ]);

    const bookings: DayBooking[] = rows.map(({ r, guest, tableNumbers, hasPreorder }) => ({
      id: r.id,
      guestName: guest?.displayName.trim() || `${guest?.firstName ?? ''} ${guest?.lastName ?? ''}`.trim(),
      guests: r.guests,
      status: r.status,
      start: Date.parse(formatDbTime(r.reservedFor)),
      durationMin: r.durationMin || visitMin,
      expectedArrival: r.expectedArrival ? Date.parse(formatDbTime(r.expectedArrival)) : null,
      seatedAt: r.seatedAt ? Date.parse(formatDbTime(r.seatedAt)) : null,
      tableNumbers: tableNumbers.length ? tableNumbers : [],
      hasPreorder,
    }));
    const todays = bookings.filter((b) => b.start < tomorrowStart.getTime());
    const tomorrows = bookings.filter((b) => b.start >= tomorrowStart.getTime());

    const byStatus = (status: string) => tableStates.find((t) => t.status === status)?.n ?? 0;
    const shiftsToday = shifts.filter((s) => s.date === today);
    const covered = new Set(shiftsToday.filter((s) => s.status !== 'DECLINED').map((s) => s.role));
    const problems = shifts.filter((s) => s.status === 'SWAP_REQUESTED' || s.status === 'DECLINED');
    const staffCount = (status: string) => staff.filter((s) => s.status === status).reduce((n, s) => n + s.n, 0);

    return {
      venue_id: venueId,
      day: today,
      timezone: VENUE_TIME_ZONE,
      generated_at: now.toISOString(),
      today: { ...totals(todays), ...floorNow(todays, now.getTime(), holdMin) },
      tomorrow: totals(tomorrows),
      tables: {
        total: tableStates.reduce((n, t) => n + t.n, 0),
        seats: tableStates.reduce((n, t) => n + t.seats, 0),
        free: byStatus('FREE'),
        occupied: byStatus('OCCUPIED'),
        reserved: byStatus('RESERVED'),
        cleaning: byStatus('CLEANING'),
      },
      shifts: {
        today: shiftsToday.map((s) => ({ id: s.id, staff_name: s.staffName, role: s.role, start_time: s.startTime, end_time: s.endTime, status: s.status })),
        problems: problems.slice(0, 20).map((s) => ({ id: s.id, staff_name: s.staffName, role: s.role, date: s.date, start_time: s.startTime, end_time: s.endTime, status: s.status, ...(s.reason ? { reason: s.reason } : {}) })),
        problems_count: problems.length,
        // Roles of the schedule nobody covers today.
        roles_without_shift: [...new Set(roles.map((r) => r.key))].filter((key) => !covered.has(key)),
      },
      menu: { dishes: menu.dishes, stopped: menu.stopped },
      staff: { active: staffCount('ACTIVE'), invited: staffCount('INVITED') },
      waiter_calls_pending: live.calls,
      orders_active: live.orders,
      ...(change && (change.status === 'PENDING' || change.status === 'REJECTED')
        ? { change_request: { id: change.id, status: change.status, created_at: formatDbTime(change.createdAt), ...(change.note ? { note: change.note } : {}) } }
        : {}),
    };
  }
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const toBooking = (r: { userId: string; reservedFor: string; status: string; guests: number; source: string; createdAt: string }): ReportBooking => ({
  userId: r.userId,
  start: Date.parse(formatDbTime(r.reservedFor)),
  status: r.status,
  guests: r.guests,
  source: r.source,
  createdAt: Date.parse(formatDbTime(r.createdAt)),
});
const dayStart = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return venueLocalTime(y, m, d, 0);
};

@Injectable()
export class VenueReportsService {
  constructor(
    private readonly repo: VenueOverviewRepository,
    private readonly access: VenueAccessService,
    private readonly clock: Clock,
  ) {}

  /**
   * Bookings, guests, money and the team's scheduled hours over venue days `from`–`to` (inclusive),
   * compared with as many days right before (BACKEND_TASKS №45). Default: the last 30 days.
   */
  async report(userId: string, id: string, q: { from?: string; to?: string }) {
    const venueId = await this.access.requireCapability(userId, id, 'venue.analytics');
    return this.build(venueId, q);
  }

  /** The same report without an access check, for the team's CRM (TWENTY_PLAN T2). */
  async build(venueId: string, q: { from?: string; to?: string }) {
    const now = this.clock.now();
    const today = dayKey(now);
    const to = q.to || today;
    const from = q.from || addDays(to, -29);
    if (!DAY_RE.test(from) || !DAY_RE.test(to) || to < from) throw badRequest('invalid_date');
    const days = dayDiff(from, to) + 1;
    if (days > 366) throw badRequest('period_too_long');
    const prevTo = addDays(from, -1);
    const prevFrom = addDays(prevTo, -(days - 1));
    const [venue, app] = await Promise.all([this.repo.venue(venueId), this.repo.application(venueId)]);
    const ids = [...new Set([venueId, app?.id, app?.venueId].filter((x): x is string => Boolean(x)))];
    const holdMin = venue?.holdMinutes || DEFAULT_HOLD_MIN;
    const start = dayStart(from);
    const end = dayStart(addDays(to, 1));
    const prevStart = dayStart(prevFrom);

    const [rows, prevRows, money, prevMoney, shifts] = await Promise.all([
      this.repo.reportBookings(venueId, start, end),
      this.repo.reportBookings(venueId, prevStart, start),
      this.repo.revenue(venueId, start, end),
      this.repo.revenue(venueId, prevStart, start),
      this.repo.shiftsBetween(ids, from, to),
    ]);
    const list = rows.map(toBooking);
    const previous = prevRows.map(toBooking);
    const history = (await this.repo.history(venueId, [...new Set(list.map((b) => b.userId))], end)).map(toBooking);
    const nowMs = now.getTime();
    const summary = summarize(list, nowMs, holdMin);
    const previousSummary = summarize(previous, nowMs, holdMin);
    const periodDays = Array.from({ length: days }, (_, i) => addDays(from, i));

    // Scheduled hours: declined shifts are not worked (as in the cabinet's team report).
    const worked = shifts.filter((s) => s.status !== 'DECLINED');
    const hours = Math.round(worked.reduce((n, s) => n + shiftHours(s.startTime, s.endTime), 0) * 100) / 100;
    const byRole = new Map<string, { role: string; hours: number; shifts: number; people: Set<string> }>();
    const byPerson = new Map<string, { staff_id: string; name: string; role: string; hours: number; shifts: number; declined: number; swaps: number }>();
    for (const s of shifts) {
      const person = byPerson.get(s.staffId) ?? { staff_id: s.staffId, name: s.staffName, role: s.role, hours: 0, shifts: 0, declined: 0, swaps: 0 };
      if (s.status === 'DECLINED') person.declined++;
      else {
        const h = shiftHours(s.startTime, s.endTime);
        person.hours = Math.round((person.hours + h) * 100) / 100;
        person.shifts++;
        const role = byRole.get(s.role) ?? { role: s.role, hours: 0, shifts: 0, people: new Set<string>() };
        role.hours = Math.round((role.hours + h) * 100) / 100;
        role.shifts++;
        role.people.add(s.staffId);
        byRole.set(s.role, role);
      }
      if (s.status === 'SWAP_REQUESTED') person.swaps++;
      byPerson.set(s.staffId, person);
    }

    return {
      venue_id: venueId,
      timezone: VENUE_TIME_ZONE,
      period: { from, to, days },
      previous_period: { from: prevFrom, to: prevTo },
      summary,
      previous_summary: previousSummary,
      changes: { bookings: change(summary.bookings, previousSummary.bookings), covers: change(summary.covers, previousSummary.covers) },
      by_day: byDay(list, periodDays, nowMs, holdMin),
      by_hour: byHour(list, nowMs, holdMin),
      by_weekday: byWeekday(list, periodDays, nowMs, holdMin),
      by_source: bySource(list),
      lead_time: leadTime(list),
      returning_guests: returningGuests(list, history),
      revenue: {
        total: money.total,
        orders: money.orders,
        preorders_total: money.preorders,
        // Per guest who came (arrived visits' covers); null without such guests.
        avg_check_per_guest: summary.arrived ? Math.round(money.total / Math.max(1, list.filter((b) => b.status === 'CHECKED_IN' && b.start <= nowMs).reduce((n, b) => n + b.guests, 0))) : null,
        revenue_per_labor_hour: hours ? Math.round(money.total / hours) : null,
        previous_total: prevMoney.total,
        change: change(money.total, prevMoney.total),
      },
      team: {
        hours,
        shifts: worked.length,
        by_role: [...byRole.values()].map((r) => ({ role: r.role, hours: r.hours, shifts: r.shifts, people: r.people.size })).sort((a, b) => b.hours - a.hours),
        by_person: [...byPerson.values()].sort((a, b) => b.hours - a.hours),
      },
    };
  }
}

/** The owner's or a manager's start of the day (venue.analytics or venue.reservations). */
@Roles('staff', 'restaurant', 'admin')
@Controller('api/v1/restaurant/venues')
export class VenueOverviewController {
  constructor(
    private readonly overview: VenueOverviewService,
    private readonly reports: VenueReportsService,
  ) {}

  @Get(':venueId/today')
  today(@CurrentUser() user: AuthUser, @Param('venueId') id: string) {
    return this.overview.today(user.id, id);
  }

  /** ?from=YYYY-MM-DD&to=YYYY-MM-DD (venue days, inclusive; the last 30 days by default). venue.analytics. */
  @Get(':venueId/reports')
  report(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.reports.report(user.id, id, { from, to });
  }
}

@Module({ providers: [VenueOverviewRepository, VenueOverviewService, VenueReportsService], controllers: [VenueOverviewController], exports: [VenueReportsService] })
export class VenueOverviewModule {}
export type VenueReport = Awaited<ReturnType<VenueReportsService['build']>>;
