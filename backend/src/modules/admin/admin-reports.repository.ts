import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { type SQL, and, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import {
  applications,
  orders,
  platformAudit,
  profileChangeRequests,
  reservations,
  sessions,
  staffMembers,
  tables,
  users,
  venueRoles,
  venues,
  waiterCalls,
} from '../../database/schema/index.js';
import { likePattern, type ListQuery } from './domain/list-query.js';

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

const n = sql<number>`count(*)::int`;
const count = (q: Promise<Array<{ n: number }>>) => q.then((r) => r[0]?.n ?? 0);

/** A person's name as the console shows it: display name, else first + last name. */
const personName = (u: typeof users) => sql`coalesce(nullif(trim(${u.displayName}), ''), trim(${u.firstName} || ' ' || ${u.lastName}))`;
/** Any of the three languages of a localized jsonb column. */
const anyLocale = (col: SQL | typeof venues.name | typeof applications.name, pattern: string) =>
  sql`(${col}->>'ru' ilike ${pattern} or ${col}->>'en' ilike ${pattern} or ${col}->>'ro' ilike ${pattern})`;

/** Active bookings of a venue: confirmed or waiting, and the guests sitting now. */
const ACTIVE_RESERVATIONS = ['PENDING', 'CONFIRMED', 'CHECKED_IN'];

export type PeopleFilter = { roles: string[] };
export type CompanyFilter = { statuses: string[]; suspended?: boolean; bookingPaused?: boolean };
export type ReservationFilter = { statuses: string[]; venueId?: string; from?: Date; until?: Date };
export type OrderFilter = { statuses: string[]; paid?: boolean; venueId?: string };

export type AuditFilter = {
  from?: Date;
  until?: Date;
  actorId?: string;
  /** Exact actions (user.role_changed…). */
  actions: string[];
  /** A family of actions: `venue` = venue.*. */
  actionPrefix?: string;
  targetType?: string;
  targetId?: string;
  after?: { at: string; id: string };
};

/** A page of rows and how many match the filter. */
export type Page<T> = { rows: T[]; total: number };

/** Read-only reports for the admin console (they read across every area on purpose). */
@Injectable()
export class AdminReportsRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  async overview() {
    const [roles, apps, res, ords, calls, changes] = await Promise.all([
      this.db.select({ role: users.role, n }).from(users).groupBy(users.role),
      this.db.select({ status: applications.status, n }).from(applications).groupBy(applications.status),
      this.db.select({ status: reservations.status, n }).from(reservations).groupBy(reservations.status),
      this.db.select({ status: orders.status, n, sum: sql<number>`coalesce(sum(${orders.total}), 0)::int` }).from(orders).groupBy(orders.status),
      count(this.db.select({ n }).from(waiterCalls).where(eq(waiterCalls.status, 'PENDING'))),
      count(this.db.select({ n }).from(profileChangeRequests).where(eq(profileChangeRequests.status, 'PENDING'))),
    ]);
    const by = <T extends { n: number }>(rows: T[], key: (r: T) => string) => Object.fromEntries(rows.map((r) => [key(r), r.n]));
    const role = by(roles, (r) => r.role);
    const app = by(apps, (r) => r.status);
    const resBy = by(res, (r) => r.status);
    const ordBy = by(ords, (r) => r.status);
    const total = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
    return {
      users_total: total(role),
      guests_total: role.guest ?? 0,
      owners_total: role.restaurant ?? 0,
      staff_total: role.staff ?? 0,
      venues_published: app.PUBLISHED ?? 0,
      applications_pending: (app.SUBMITTED ?? 0) + (app.UNDER_REVIEW ?? 0) + (app.APPROVED ?? 0),
      reservations_active: (resBy.CONFIRMED ?? 0) + (resBy.CHECKED_IN ?? 0),
      reservations_total: total(resBy),
      orders_total: total(ordBy),
      orders_paid: ordBy.PAID ?? 0,
      revenue_paid_mdl: ords.find((o) => o.status === 'PAID')?.sum ?? 0,
      waiter_calls_pending: calls,
      change_requests_open: changes,
      reservations_by_status: resBy,
      orders_by_status: ordBy,
    };
  }

  /**
   * Figures of one period [start, until) (BACKEND_TASKS №85): revenue of the orders paid in it, bookings
   * and orders made in it, applications submitted and venues published in it, new accounts.
   */
  async periodFigures(start: Date, until: Date) {
    const [from, to] = [start.toISOString(), until.toISOString()];
    const within = (col: Parameters<typeof gte>[0]) => and(gte(col, from), lt(col, to));
    const [revenue, bookings, cancelled, ords, submitted, published, signups] = await Promise.all([
      this.db
        .select({ sum: sql<number>`coalesce(sum(${orders.total}), 0)::int`, n })
        .from(orders)
        .where(and(eq(orders.status, 'PAID'), within(sql`coalesce(${orders.paidAt}, ${orders.updatedAt})`))),
      count(this.db.select({ n }).from(reservations).where(within(reservations.createdAt))),
      count(this.db.select({ n }).from(reservations).where(and(within(reservations.createdAt), inArray(reservations.status, ['CANCELLED', 'NO_SHOW'])))),
      count(this.db.select({ n }).from(orders).where(within(orders.createdAt))),
      count(this.db.select({ n }).from(applications).where(within(applications.submittedAt))),
      count(this.db.select({ n }).from(applications).where(within(applications.publishedAt))),
      count(this.db.select({ n }).from(users).where(within(users.createdAt))),
    ]);
    return {
      revenue_paid_mdl: revenue[0]?.sum ?? 0,
      orders_paid: revenue[0]?.n ?? 0,
      reservations: bookings,
      reservations_cancelled: cancelled,
      orders: ords,
      applications_submitted: submitted,
      venues_published: published,
      new_users: signups,
    };
  }

  private async paged<T>(rows: (limit?: number, offset?: number) => Promise<T[]>, total: () => Promise<number>, q: ListQuery): Promise<Page<T>> {
    const [list, n] = await Promise.all([rows(q.limit, q.offset), total()]);
    return { rows: list, total: n };
  }

  people(q: ListQuery, f: PeopleFilter): Promise<Page<typeof users.$inferSelect>> {
    const p = likePattern(q.q);
    const where = and(
      f.roles.length ? inArray(users.role, f.roles) : undefined,
      q.q ? or(ilike(users.email, p), ilike(users.phone, p), sql`${personName(users)} ilike ${p}`, eq(users.id, q.q)) : undefined,
    );
    return this.paged(
      (limit, offset) => {
        const base = this.db.select().from(users).where(where).orderBy(desc(users.createdAt), desc(users.id)).offset(offset ?? 0);
        return limit === undefined ? base : base.limit(limit);
      },
      () => count(this.db.select({ n }).from(users).where(where)),
      q,
    );
  }

  /** One account for the person card (BACKEND_TASKS №80). */
  async person(id: string) {
    const [row] = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
    return row ?? null;
  }

  /** Venues the person owns (applications) or works at as staff. */
  async personVenues(userId: string) {
    const [owned, staff] = await Promise.all([
      this.db
        .select({
          applicationId: applications.id,
          venueId: applications.venueId,
          name: applications.name,
          status: applications.status,
          updatedAt: applications.updatedAt,
        })
        .from(applications)
        .where(eq(applications.ownerUserId, userId))
        .orderBy(desc(applications.updatedAt), desc(applications.id)),
      this.db
        .select({
          venueId: staffMembers.venueId,
          role: staffMembers.role,
          status: staffMembers.status,
          roleName: venueRoles.name,
          venueName: venues.name,
          createdAt: staffMembers.createdAt,
        })
        .from(staffMembers)
        .leftJoin(venues, eq(venues.id, staffMembers.venueId))
        .leftJoin(venueRoles, and(eq(venueRoles.venueId, staffMembers.venueId), eq(venueRoles.key, staffMembers.role)))
        .where(and(eq(staffMembers.userId, userId), inArray(staffMembers.status, ['ACTIVE', 'INVITED', 'PENDING_APPROVAL'])))
        .orderBy(desc(staffMembers.createdAt), desc(staffMembers.id)),
    ]);
    return { owned, staff };
  }

  /** A guest's latest bookings for the person card. */
  personReservations(userId: string, limit = 10) {
    return this.db
      .select({ r: reservations, venueName: venues.name, tableNumber: tables.number })
      .from(reservations)
      .leftJoin(venues, eq(venues.id, reservations.venueId))
      .leftJoin(tables, eq(tables.id, reservations.tableId))
      .where(eq(reservations.userId, userId))
      .orderBy(desc(reservations.reservedFor), desc(reservations.id))
      .limit(limit);
  }

  /** A guest's latest orders for the person card. */
  personOrderIds(userId: string, limit = 10) {
    return this.db
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.userId, userId))
      .orderBy(desc(orders.createdAt), desc(orders.id))
      .limit(limit)
      .then((rows) => rows.map((r) => r.id));
  }

  private companyWhere(q: ListQuery, f: CompanyFilter) {
    const p = likePattern(q.q);
    return and(
      f.statuses.length ? inArray(applications.status, f.statuses) : undefined,
      f.suspended === undefined ? undefined : f.suspended ? isNotNull(venues.suspendedAt) : isNull(venues.suspendedAt),
      f.bookingPaused === undefined ? undefined : eq(sql`coalesce(${venues.bookingPaused}, false)`, f.bookingPaused),
      q.q
        ? or(
            anyLocale(applications.name, p),
            ilike(applications.phone, p),
            ilike(applications.email, p),
            ilike(users.email, p),
            sql`${personName(users)} ilike ${p}`,
            eq(applications.id, q.q),
            eq(applications.venueId, q.q),
          )
        : undefined,
    );
  }

  /** Applications with their owner, venue and operational counts (BACKEND_TASKS №82). */
  private companySelect() {
    return this.db
      .select({
        app: applications,
        owner: { email: users.email, displayName: users.displayName, firstName: users.firstName, lastName: users.lastName },
        venue: { bookingPaused: venues.bookingPaused, bookingPausedReason: venues.bookingPausedReason, suspendedAt: venues.suspendedAt, suspendReason: venues.suspendReason },
        tableCount: sql<number>`(select count(*)::int from ${tables} tc where tc.venue_id = ${applications.venueId} and tc.seats > 0)`,
        reservationsActive: sql<number>`(select count(*)::int from ${reservations} ra where ra.venue_id = ${applications.venueId} and ra.status in (${sql.join(
          ACTIVE_RESERVATIONS.map((s) => sql`${s}`),
          sql`, `,
        )}))`,
      })
      .from(applications)
      .leftJoin(users, eq(users.id, applications.ownerUserId))
      .leftJoin(venues, eq(venues.id, applications.venueId));
  }

  companies(q: ListQuery, f: CompanyFilter) {
    const where = this.companyWhere(q, f);
    return this.paged(
      (limit, offset) => {
        const base = this.companySelect().where(where).orderBy(desc(applications.updatedAt), desc(applications.id)).offset(offset ?? 0);
        return limit === undefined ? base : base.limit(limit);
      },
      () =>
        count(
          this.db
            .select({ n })
            .from(applications)
            .leftJoin(users, eq(users.id, applications.ownerUserId))
            .leftJoin(venues, eq(venues.id, applications.venueId))
            .where(where),
        ),
      q,
    );
  }

  /** One company by application id or venue id. */
  async company(id: string) {
    const [row] = await this.companySelect().where(or(eq(applications.id, id), eq(applications.venueId, id))).limit(1);
    return row;
  }

  /** Today's and upcoming bookings of a venue and its last paid revenue, for the drawer. */
  async companyFigures(venueId: string, now: Date) {
    const since = new Date(now.getTime() - 30 * 86_400_000).toISOString();
    const [upcoming, last30, revenue30, floor] = await Promise.all([
      count(
        this.db
          .select({ n })
          .from(reservations)
          .where(and(eq(reservations.venueId, venueId), inArray(reservations.status, ['PENDING', 'CONFIRMED']), gte(reservations.reservedFor, now.toISOString()))),
      ),
      count(this.db.select({ n }).from(reservations).where(and(eq(reservations.venueId, venueId), gte(reservations.createdAt, since)))),
      this.db
        .select({ sum: sql<number>`coalesce(sum(${orders.total}), 0)::int` })
        .from(orders)
        .where(and(eq(orders.venueId, venueId), eq(orders.status, 'PAID'), gte(sql`coalesce(${orders.paidAt}, ${orders.updatedAt})`, since))),
      this.db
        .select({ total: n, free: sql<number>`count(*) filter (where ${tables.status} = 'FREE')::int`, seats: sql<number>`coalesce(sum(${tables.seats}), 0)::int` })
        .from(tables)
        .where(eq(tables.venueId, venueId)),
    ]);
    return {
      reservationsUpcoming: upcoming,
      reservations30d: last30,
      revenuePaid30d: revenue30[0]?.sum ?? 0,
      tablesFree: floor[0]?.free ?? 0,
      seatsTotal: floor[0]?.seats ?? 0,
    };
  }

  /** Pause / resume online booking of a venue by an admin (BACKEND_TASKS №82). */
  async lockVenue(tx: Tx, id: string) {
    const [row] = await tx
      .select({ id: venues.id, bookingPaused: venues.bookingPaused, bookingPausedReason: venues.bookingPausedReason })
      .from(venues)
      .where(eq(venues.id, id))
      .for('update');
    return row;
  }

  async setBookingPause(tx: Tx, id: string, paused: boolean, reason: string) {
    await tx.update(venues).set({ bookingPaused: paused, bookingPausedReason: paused ? reason : '' }).where(eq(venues.id, id));
  }

  private reservationWhere(q: ListQuery, f: ReservationFilter) {
    const p = likePattern(q.q);
    return and(
      f.statuses.length ? inArray(reservations.status, f.statuses) : undefined,
      f.venueId ? eq(reservations.venueId, f.venueId) : undefined,
      f.from ? gte(reservations.reservedFor, f.from.toISOString()) : undefined,
      f.until ? lt(reservations.reservedFor, f.until.toISOString()) : undefined,
      q.q
        ? or(
            ilike(reservations.id, `${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`),
            ilike(users.email, p),
            ilike(users.phone, p),
            sql`${personName(users)} ilike ${p}`,
            anyLocale(venues.name, p),
          )
        : undefined,
    );
  }

  reservations(q: ListQuery, f: ReservationFilter) {
    const where = this.reservationWhere(q, f);
    return this.paged(
      (limit, offset) => {
        const base = this.db
          .select({ r: reservations, venueName: venues.name, tableNumber: tables.number, guest: { email: users.email, displayName: users.displayName, firstName: users.firstName, lastName: users.lastName } })
          .from(reservations)
          .leftJoin(venues, eq(venues.id, reservations.venueId))
          .leftJoin(tables, eq(tables.id, reservations.tableId))
          .leftJoin(users, eq(users.id, reservations.userId))
          .where(where)
          .orderBy(desc(reservations.reservedFor), desc(reservations.id))
          .offset(offset ?? 0);
        return limit === undefined ? base : base.limit(limit);
      },
      () =>
        count(
          this.db
            .select({ n })
            .from(reservations)
            .leftJoin(venues, eq(venues.id, reservations.venueId))
            .leftJoin(users, eq(users.id, reservations.userId))
            .where(where),
        ),
      q,
    );
  }

  private orderWhere(q: ListQuery, f: OrderFilter) {
    const p = likePattern(q.q);
    return and(
      f.statuses.length ? inArray(orders.status, f.statuses) : undefined,
      f.paid === undefined ? undefined : f.paid ? eq(orders.status, 'PAID') : sql`${orders.status} <> 'PAID'`,
      f.venueId ? eq(orders.venueId, f.venueId) : undefined,
      q.q
        ? or(
            ilike(orders.id, `${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`),
            ilike(orders.checkNumber, p),
            ilike(users.email, p),
            sql`${personName(users)} ilike ${p}`,
            anyLocale(venues.name, p),
          )
        : undefined,
    );
  }

  /** Ids of a page of orders, newest first; the records are loaded by OrdersRepository. */
  orderIds(q: ListQuery, f: OrderFilter): Promise<Page<string>> {
    const where = this.orderWhere(q, f);
    return this.paged(
      async (limit, offset) => {
        const base = this.db
          .select({ id: orders.id })
          .from(orders)
          .leftJoin(users, eq(users.id, orders.userId))
          .leftJoin(venues, eq(venues.id, orders.venueId))
          .where(where)
          .orderBy(desc(orders.createdAt), desc(orders.id))
          .offset(offset ?? 0);
        return (await (limit === undefined ? base : base.limit(limit))).map((r) => r.id);
      },
      () =>
        count(
          this.db
            .select({ n })
            .from(orders)
            .leftJoin(users, eq(users.id, orders.userId))
            .leftJoin(venues, eq(venues.id, orders.venueId))
            .where(where),
        ),
      q,
    );
  }

  /** The table session and the booking an order belongs to (BACKEND_TASKS №81). */
  async orderLinks(o: { sessionId: string; reservationId: string }) {
    const [session] = o.sessionId
      ? await this.db
          .select({ s: sessions, tableNumber: tables.number })
          .from(sessions)
          .leftJoin(tables, eq(tables.id, sessions.tableId))
          .where(eq(sessions.id, o.sessionId))
      : [];
    const reservationId = o.reservationId || session?.s.reservationId || '';
    const [reservation] = reservationId
      ? await this.db
          .select({ r: reservations, tableNumber: tables.number })
          .from(reservations)
          .leftJoin(tables, eq(tables.id, reservations.tableId))
          .where(eq(reservations.id, reservationId))
      : [];
    return { session, reservation };
  }

  /**
   * The platform journal, newest first (BACKEND_TASKS №79), after the keyset `after` (created_at, id);
   * one row more than `limit` tells whether a next page exists.
   */
  audit(f: AuditFilter, limit: number) {
    return this.db
      .select({ e: platformAudit, actorName: sql<string>`coalesce(${personName(users)}, ${users.email}, '')`, actorEmail: users.email })
      .from(platformAudit)
      .leftJoin(users, eq(users.id, platformAudit.actorUserId))
      .where(
        and(
          f.from ? gte(platformAudit.createdAt, f.from.toISOString()) : undefined,
          f.until ? lt(platformAudit.createdAt, f.until.toISOString()) : undefined,
          f.actorId ? eq(platformAudit.actorUserId, f.actorId) : undefined,
          f.actions.length || f.actionPrefix
            ? or(
                f.actions.length ? inArray(platformAudit.action, f.actions) : undefined,
                f.actionPrefix ? ilike(platformAudit.action, `${f.actionPrefix}.%`) : undefined,
              )
            : undefined,
          f.targetType ? eq(platformAudit.targetType, f.targetType) : undefined,
          f.targetId ? eq(platformAudit.targetId, f.targetId) : undefined,
          f.after ? sql`(${platformAudit.createdAt}, ${platformAudit.id}) < (${f.after.at}::timestamptz, ${f.after.id})` : undefined,
        ),
      )
      .orderBy(desc(platformAudit.createdAt), desc(platformAudit.id))
      .limit(limit + 1);
  }

  async reservationExists(id: string): Promise<boolean> {
    const [row] = await this.db.select({ id: reservations.id }).from(reservations).where(eq(reservations.id, id)).limit(1);
    return Boolean(row);
  }

  guests(ids?: string[]) {
    const q = this.db.select({ id: users.id, email: users.email, phone: users.phone, displayName: users.displayName, firstName: users.firstName, lastName: users.lastName }).from(users);
    if (ids === undefined) return q;
    return ids.length ? q.where(inArray(users.id, ids)) : Promise.resolve([]);
  }
}
