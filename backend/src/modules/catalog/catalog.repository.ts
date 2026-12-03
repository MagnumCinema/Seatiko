import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, getTableColumns, inArray, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import { applications, cities, collections, menuItems, reservations, reservationTables, tables, venues, waitlistEntries } from '../../database/schema/index.js';

/** The pool or an open transaction: reads made inside a transaction must use its connection. */
export type Db = Pick<Database, 'select'>;

export type CityRecord = typeof cities.$inferSelect;
/** A venue with live counts; `preview` marks an application shown before publication. */
export type VenueRecord = typeof venues.$inferSelect & { freeTables: number; tableCount: number; totalSeats: number; preview?: true };
export type TableRecord = typeof tables.$inferSelect;
export type MenuItemRecord = typeof menuItems.$inferSelect;
export type ApplicationRecord = typeof applications.$inferSelect;

/** Active booking of a table: the window it blocks, from reservation_tables. */
export type TableBlock = { reservationId: string; tableId: string; from: string; until: string };

// Qualified by hand: Drizzle drops table names inside select fields, and "id" would be ambiguous.
const freeTables = sql<number>`(select count(*)::int from "tables" ft where ft.venue_id = "venues"."id" and ft.status = 'FREE')`.as('free_tables');
/** Tables guests can book (with seats), whatever their state now. */
const tableCount = sql<number>`(select count(*)::int from "tables" tc where tc.venue_id = "venues"."id" and tc.seats > 0)`.as('table_count');
/** Seats of the whole floor (the largest party the venue can seat by joining tables). */
const totalSeats = sql<number>`(select coalesce(sum(ts.seats), 0)::int from "tables" ts where ts.venue_id = "venues"."id")`.as('total_seats');

/**
 * Average minutes guests stayed at the venue's tables over the last 30 days (closed sessions of
 * 10 min to 6 h), else its default visit length, else 90.
 */
export const TURNOVER_SQL = sql.raw(`coalesce((select round(avg(extract(epoch from (s.closed_at - s.started_at)) / 60))::int from sessions s
  where s.venue_id = "venues"."id" and s.status = 'CLOSED' and s.closed_at > now() - interval '30 days'
    and s.closed_at - s.started_at between interval '10 minutes' and interval '6 hours'), nullif("venues"."visit_duration_min", 0), 90)`);

/** Read queries of the public catalog. No rules here. */
@Injectable()
export class CatalogRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  listCities(): Promise<CityRecord[]> {
    return this.db.select().from(cities).orderBy(asc(cities.id));
  }

  async getCity(id: string): Promise<CityRecord | undefined> {
    const [row] = await this.db.select().from(cities).where(eq(cities.id, id));
    return row;
  }

  /** Venues on the site: an admin's suspended ones are left out (BACKEND_TASKS №78). */
  listVenues(cityId?: string): Promise<VenueRecord[]> {
    return this.db
      .select({ ...venueColumns(), freeTables, tableCount, totalSeats })
      .from(venues)
      .where(and(isNull(venues.suspendedAt), cityId ? eq(venues.cityId, cityId) : undefined))
      .orderBy(asc(venues.id));
  }

  async getVenue(id: string, db: Db = this.db): Promise<VenueRecord | undefined> {
    const [row] = await db.select({ ...venueColumns(), freeTables, tableCount, totalSeats }).from(venues).where(eq(venues.id, id));
    return row;
  }

  async getApplication(id: string): Promise<ApplicationRecord | undefined> {
    const [row] = await this.db.select().from(applications).where(eq(applications.id, id));
    return row;
  }

  /** Venue ids taking online bookings: a table with seats, not paused by the owner (bookable on the map). */
  async bookableVenueIds(): Promise<Set<string>> {
    const rows = await this.db
      .selectDistinct({ id: tables.venueId })
      .from(tables)
      .innerJoin(venues, eq(venues.id, tables.venueId))
      .where(and(sql`${tables.seats} > 0`, eq(venues.bookingPaused, false), isNull(venues.suspendedAt)));
    return new Set(rows.map((r) => r.id));
  }

  /** Average minutes guests stayed at the venue's tables lately (TURNOVER_SQL). */
  async turnoverMinutes(venueId: string): Promise<number> {
    const [row] = await this.db.select({ min: sql<number>`${TURNOVER_SQL}` }).from(venues).where(eq(venues.id, venueId));
    return row?.min ?? 90;
  }

  listTables(venueId: string): Promise<TableRecord[]> {
    return this.db.select().from(tables).where(eq(tables.venueId, venueId)).orderBy(asc(tables.number));
  }

  listTablesOf(venueIds: string[]): Promise<TableRecord[]> {
    if (!venueIds.length) return Promise.resolve([]);
    return this.db.select().from(tables).where(inArray(tables.venueId, venueIds));
  }

  /** Dishes on sale (not stopped). */
  listMenu(venueId: string): Promise<MenuItemRecord[]> {
    return this.db.select().from(menuItems).where(and(eq(menuItems.venueId, venueId), eq(menuItems.stopped, false)));
  }

  menuItemsByIds(ids: string[], db: Db = this.db): Promise<MenuItemRecord[]> {
    if (!ids.length) return Promise.resolve([]);
    return db.select().from(menuItems).where(inArray(menuItems.id, ids));
  }

  listCollections() {
    return this.db.select().from(collections).orderBy(asc(collections.position));
  }

  /** Active (confirmed / checked-in) bookings of these tables overlapping [from, until). */
  async activeBlocks(tableIds: string[], from: Date, until: Date): Promise<TableBlock[]> {
    if (!tableIds.length) return [];
    const range = `[${from.toISOString()},${until.toISOString()})`;
    return this.db
      .select({
        reservationId: reservationTables.reservationId,
        tableId: reservationTables.tableId,
        from: sql<string>`lower(${reservationTables.blocks})::text`,
        until: sql<string>`upper(${reservationTables.blocks})::text`,
      })
      .from(reservationTables)
      .where(and(inArray(reservationTables.tableId, tableIds), eq(reservationTables.active, true), sql`${reservationTables.blocks} && ${range}::tstzrange`));
  }

  /** Reservations shown on the public board (not cancelled / no-show), with their primary table. */
  /** Bookings on the board, optionally only those starting in [from, until) (BACKEND_TASKS №65). */
  scheduleReservations(venueId: string, from?: Date, until?: Date) {
    return this.db
      .select({
        id: reservations.id,
        tableId: reservations.tableId,
        tableNumber: tables.number,
        reservedFor: reservations.reservedFor,
        expectedArrival: reservations.expectedArrival,
        durationMin: reservations.durationMin,
      })
      .from(reservations)
      .leftJoin(tables, eq(tables.id, reservations.tableId))
      .where(
        and(
          eq(reservations.venueId, venueId),
          sql`${reservations.status} not in ('CANCELLED', 'NO_SHOW')`,
          from ? sql`${reservations.reservedFor} >= ${from.toISOString()}` : undefined,
          until ? sql`${reservations.reservedFor} < ${until.toISOString()}` : undefined,
        ),
      );
  }

  async waitingCount(venueId: string): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(waitlistEntries)
      .where(and(eq(waitlistEntries.venueId, venueId), eq(waitlistEntries.status, 'WAITING')));
    return row?.n ?? 0;
  }
}

const venueColumns = () => getTableColumns(venues);
