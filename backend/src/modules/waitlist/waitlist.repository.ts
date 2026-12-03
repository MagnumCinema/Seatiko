import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, gt, inArray, or, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import { TURNOVER_SQL } from '../catalog/catalog.repository.js';
import { tables, venues, waitlistEntries } from '../../database/schema/index.js';

export type EntryRow = typeof waitlistEntries.$inferSelect;
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
export type Db = Database | Tx;

@Injectable()
export class WaitlistRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  async byId(id: string, db: Db = this.db): Promise<EntryRow | undefined> {
    const [row] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.id, id));
    return row;
  }

  async lock(tx: Tx, id: string): Promise<EntryRow | undefined> {
    const [row] = await tx.select().from(waitlistEntries).where(eq(waitlistEntries.id, id)).for('update');
    return row;
  }

  async insert(row: typeof waitlistEntries.$inferInsert): Promise<void> {
    await this.db.insert(waitlistEntries).values(row);
  }

  async update(tx: Tx, id: string, patch: Partial<typeof waitlistEntries.$inferInsert>): Promise<void> {
    await tx.update(waitlistEntries).set(patch).where(eq(waitlistEntries.id, id));
  }

  async hasActive(userId: string, venueId: string, db: Db = this.db): Promise<boolean> {
    const [row] = await db
      .select({ id: waitlistEntries.id })
      .from(waitlistEntries)
      .where(and(eq(waitlistEntries.userId, userId), eq(waitlistEntries.venueId, venueId), inArray(waitlistEntries.status, ['WAITING', 'READY'])))
      .limit(1);
    return Boolean(row);
  }

  byUser(userId: string): Promise<EntryRow[]> {
    return this.db.select().from(waitlistEntries).where(eq(waitlistEntries.userId, userId)).orderBy(desc(waitlistEntries.createdAt));
  }

  /** Active entries of the venue plus the ones closed after `cutoff`; only those changed after `updatedSince`. */
  forVenue(venueId: string, cutoff: Date, updatedSince?: Date): Promise<EntryRow[]> {
    return this.db
      .select()
      .from(waitlistEntries)
      .where(
        and(
          eq(waitlistEntries.venueId, venueId),
          or(inArray(waitlistEntries.status, ['WAITING', 'READY']), gt(waitlistEntries.createdAt, cutoff.toISOString())),
          updatedSince ? gt(waitlistEntries.updatedAt, updatedSince.toISOString()) : undefined,
        ),
      );
  }

  /** WAITING queues (in join order) of these venues, for positions. */
  waitingOf(venueIds: string[]): Promise<Array<{ id: string; venueId: string }>> {
    if (!venueIds.length) return Promise.resolve([]);
    return this.db
      .select({ id: waitlistEntries.id, venueId: waitlistEntries.venueId })
      .from(waitlistEntries)
      .where(and(inArray(waitlistEntries.venueId, venueIds), eq(waitlistEntries.status, 'WAITING')))
      .orderBy(asc(waitlistEntries.createdAt));
  }

  /** Venue facts for enrichment: name, free tables, table count and the real table turnover. */
  venueFacts(venueIds: string[], db: Db = this.db) {
    if (!venueIds.length) return Promise.resolve([]);
    return db
      .select({
        id: venues.id,
        name: venues.name,
        holdMinutes: venues.holdMinutes,
        callMin: venues.waitlistCallMin,
        freeTables: sql<number>`(select count(*)::int from "tables" ft where ft.venue_id = "venues"."id" and ft.status = 'FREE')`,
        tableCount: sql<number>`(select count(*)::int from "tables" tc where tc.venue_id = "venues"."id" and tc.seats > 0)`,
        turnoverMin: sql<number>`${TURNOVER_SQL}`,
      })
      .from(venues)
      .where(inArray(venues.id, venueIds));
  }

  tableNumbers(ids: string[]) {
    if (!ids.length) return Promise.resolve([]);
    return this.db.select({ id: tables.id, number: tables.number }).from(tables).where(inArray(tables.id, ids));
  }

  async lockTable(tx: Tx, id: string) {
    const [row] = await tx.select().from(tables).where(eq(tables.id, id)).for('update');
    return row;
  }


  /** READY entries called longer ago than their venue's call time (default `defaultMin`). */
  async overdueCalls(now: Date, defaultMin: number): Promise<string[]> {
    const rows = await this.db
      .select({ id: waitlistEntries.id })
      .from(waitlistEntries)
      .innerJoin(venues, eq(venues.id, waitlistEntries.venueId))
      .where(
        and(
          eq(waitlistEntries.status, 'READY'),
          sql`${waitlistEntries.notifiedAt} < ${now.toISOString()}::timestamptz - make_interval(mins => coalesce(${venues.waitlistCallMin}, ${defaultMin}))`,
        ),
      );
    return rows.map((r) => r.id);
  }
}
