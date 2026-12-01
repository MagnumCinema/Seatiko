// GET /restaurant/venues/:id/today — the venue's day for the cabinet overview in one call (BACKEND_TASKS №35),
// instead of the ten requests the overview makes now.
import { Controller, Get, Injectable, Module, Param } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, count, desc, eq, gte, inArray, lt, or, sql } from 'drizzle-orm';
import { type AuthUser, CurrentUser, Roles } from '../../core/auth/auth.decorators.js';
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
import { type DayBooking, floorNow, totals } from './domain/day-summary.js';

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

/** The owner's or a manager's start of the day (venue.analytics or venue.reservations). */
@Roles('staff', 'restaurant', 'admin')
@Controller('api/v1/restaurant/venues')
export class VenueOverviewController {
  constructor(private readonly overview: VenueOverviewService) {}

  @Get(':venueId/today')
  today(@CurrentUser() user: AuthUser, @Param('venueId') id: string) {
    return this.overview.today(user.id, id);
  }
}

@Module({ providers: [VenueOverviewRepository, VenueOverviewService], controllers: [VenueOverviewController] })
export class VenueOverviewModule {}
