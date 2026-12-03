import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, gt, gte, inArray, lt, notInArray, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import { type ApplicationBookingRules, type DraftFloorTable, type FloorLayout, applications, orders, reservations, tables, users, venues, waiterCalls } from '../../database/schema/index.js';

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
export type TableRow = typeof tables.$inferSelect;
export type VenueRow = typeof venues.$inferSelect;

/** What an owner changes at their venue: floor plan, menu, QR codes, booking rules. */
/** Filters of the cabinet's booking list (BACKEND_TASKS №29). */
export type OwnerReservationsQuery = {
  venueIds?: string[];
  from?: Date;
  to?: Date;
  statuses?: string[];
  updatedSince?: Date;
  cursor?: { at: string; id: string };
  /** A page of this size (one more row is read to know there is a next page); all rows without it. */
  limit?: number;
};

@Injectable()
export class VenueAdminRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  /** An application id stands for its published venue (resolveVenueIDLocked). */
  async resolveVenueId(id: string): Promise<string> {
    const [app] = await this.db.select({ venueId: applications.venueId }).from(applications).where(eq(applications.id, id));
    return app?.venueId || id;
  }

  async application(id: string): Promise<typeof applications.$inferSelect | undefined> {
    const [row] = await this.db.select().from(applications).where(eq(applications.id, id));
    return row;
  }

  /** The application row locked for an update of its draft floor plan. */
  async lockApplication(tx: Tx, id: string): Promise<typeof applications.$inferSelect | undefined> {
    const [row] = await tx.select().from(applications).where(eq(applications.id, id)).for('update');
    return row;
  }

  async setApplicationFloor(tx: Tx, id: string, floor: { floorTables: DraftFloorTable[]; floorLayout: FloorLayout | null }, at: string): Promise<void> {
    await tx.update(applications).set({ ...floor, updatedAt: at }).where(eq(applications.id, id));
  }

  /** The venue row locked while its floor plan is replaced (tables and layout in one go). */
  async lockVenue(tx: Tx, id: string): Promise<VenueRow | undefined> {
    const [row] = await tx.select().from(venues).where(eq(venues.id, id)).for('update');
    return row;
  }

  async setFloorLayout(tx: Tx, id: string, floorLayout: FloorLayout | null): Promise<void> {
    await tx.update(venues).set({ floorLayout }).where(eq(venues.id, id));
  }

  async setApplicationRules(id: string, rules: ApplicationBookingRules, at: string): Promise<void> {
    await this.db.update(applications).set({ bookingRules: rules, updatedAt: at }).where(eq(applications.id, id));
  }

  async venue(id: string): Promise<VenueRow | undefined> {
    const [row] = await this.db.select().from(venues).where(eq(venues.id, id));
    return row;
  }

  async updateVenue(id: string, patch: Partial<typeof venues.$inferInsert>): Promise<void> {
    await this.db.update(venues).set(patch).where(eq(venues.id, id));
  }

  tablesOf(venueId: string, db: Database | Tx = this.db): Promise<TableRow[]> {
    return db.select().from(tables).where(eq(tables.venueId, venueId)).orderBy(asc(tables.number));
  }

  async upsertTables(tx: Tx, rows: Array<typeof tables.$inferInsert>): Promise<void> {
    for (const row of rows) {
      await tx
        .insert(tables)
        .values(row)
        .onConflictDoUpdate({ target: tables.id, set: { seats: row.seats, x: row.x, y: row.y, zone: row.zone } });
    }
  }

  /** Drops tables no longer in the layout, except seated or reserved ones. */
  async dropTablesExcept(tx: Tx, venueId: string, numbers: number[]): Promise<void> {
    await tx
      .delete(tables)
      .where(and(eq(tables.venueId, venueId), notInArray(tables.number, numbers.length ? numbers : [-1]), notInArray(tables.status, ['OCCUPIED', 'RESERVED'])));
  }

  async setQr(tx: Tx, tableId: string, qrToken: string): Promise<void> {
    await tx.update(tables).set({ qrToken }).where(eq(tables.id, tableId));
  }

  /** Counts for the owner dashboard. */
  async analytics(venueId: string) {
    const [byReservation, byOrder, tableRows, pending] = await Promise.all([
      this.db.select({ status: reservations.status, n: sql<number>`count(*)::int` }).from(reservations).where(eq(reservations.venueId, venueId)).groupBy(reservations.status),
      this.db.select({ status: orders.status, n: sql<number>`count(*)::int` }).from(orders).where(eq(orders.venueId, venueId)).groupBy(orders.status),
      this.tablesOf(venueId),
      this.db.select({ n: sql<number>`count(*)::int` }).from(waiterCalls).where(and(eq(waiterCalls.venueId, venueId), eq(waiterCalls.status, 'PENDING'))),
    ]);
    return {
      reservationsByStatus: Object.fromEntries(byReservation.map((r) => [r.status, r.n])),
      ordersByStatus: Object.fromEntries(byOrder.map((r) => [r.status, r.n])),
      totalTables: tableRows.length,
      freeTables: tableRows.filter((t) => t.status === 'FREE').length,
      waiterCallsPending: pending[0]?.n ?? 0,
    };
  }

  /** Bookings at the owner's published venues (all venues for an admin), newest first. */
  /** Bookings of these venues (undefined = every venue, for admins), newest first. */
  /**
   * Bookings of the given venues (all for admins), newest first by booking time, with everything the
   * cabinet shows in one row (BACKEND_TASKS №29): tables, the venue's visit length, the guest's contacts.
   */
  ownerReservations(venueIds: string[] | undefined, q: OwnerReservationsQuery = {}) {
    const query = this.db
      .select({
        r: reservations,
        venueName: venues.name,
        venueVisitMin: venues.visitDurationMin,
        tableNumber: tables.number,
        guest: { displayName: users.displayName, firstName: users.firstName, lastName: users.lastName, email: users.email, phone: users.phone, deletedAt: users.deletedAt },
        tableIds: sql<string[]>`(select coalesce(array_agg(rt.table_id order by rt.position), '{}') from reservation_tables rt where rt.reservation_id = ${reservations.id})`,
        tableNumbers: sql<number[]>`(select coalesce(array_agg(t2.number order by rt.position), '{}') from reservation_tables rt join tables t2 on t2.id = rt.table_id where rt.reservation_id = ${reservations.id})`,
        noShows: sql<number>`(select count(*)::int from reservations g where g.user_id = ${reservations.userId} and g.status = 'NO_SHOW' and g.reserved_for > now() - interval '180 days')`,
        lateCancels: sql<number>`(select count(*)::int from reservations g where g.user_id = ${reservations.userId} and g.cancelled_late and g.reserved_for > now() - interval '180 days')`,
      })
      .from(reservations)
      .leftJoin(venues, eq(venues.id, reservations.venueId))
      .leftJoin(tables, eq(tables.id, reservations.tableId))
      .leftJoin(users, eq(users.id, reservations.userId))
      .where(
        and(
          venueIds ? inArray(reservations.venueId, venueIds.length ? venueIds : ['']) : undefined,
          q.venueIds ? inArray(reservations.venueId, q.venueIds.length ? q.venueIds : ['']) : undefined,
          q.from ? gte(reservations.reservedFor, q.from.toISOString()) : undefined,
          q.to ? lt(reservations.reservedFor, q.to.toISOString()) : undefined,
          q.statuses?.length ? inArray(reservations.status, q.statuses) : undefined,
          q.updatedSince ? gt(reservations.updatedAt, q.updatedSince.toISOString()) : undefined,
          q.cursor ? sql`(${reservations.reservedFor}, ${reservations.id}) < (${q.cursor.at}::timestamptz, ${q.cursor.id})` : undefined,
        ),
      )
      .orderBy(desc(reservations.reservedFor), desc(reservations.id));
    return q.limit ? query.limit(q.limit + 1) : query;
  }
}
