import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, inArray, lte, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import { menuItems, users, venues } from '../../database/schema/index.js';

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
export type Db = Database | Tx;
export type MenuRow = typeof menuItems.$inferSelect;
export type MenuPatch = Partial<Omit<typeof menuItems.$inferInsert, 'id' | 'venueId' | 'version'>>;

/** Menu dishes of published venues. Writes that change the order run with the venue locked. */
@Injectable()
export class MenuRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  async venue(id: string, db: Db = this.db): Promise<{ id: string; hoursText: string } | undefined> {
    const [row] = await db.select({ id: venues.id, hoursText: venues.hoursText }).from(venues).where(eq(venues.id, id));
    return row;
  }

  /** Serialises menu writes of one venue (positions are renumbered inside the transaction). */
  async lockVenue(tx: Tx, venueId: string): Promise<void> {
    await tx.execute(sql`select 1 from venues where id = ${venueId} for update`);
  }

  menuOf(venueId: string, db: Db = this.db): Promise<MenuRow[]> {
    return db.select().from(menuItems).where(eq(menuItems.venueId, venueId));
  }

  async item(id: string, db: Db = this.db): Promise<MenuRow | undefined> {
    const [row] = await db.select().from(menuItems).where(eq(menuItems.id, id));
    return row;
  }

  async insert(tx: Tx, row: typeof menuItems.$inferInsert): Promise<MenuRow> {
    const [saved] = await tx.insert(menuItems).values(row).returning();
    return saved;
  }

  /** Changes a dish and bumps its version; `expectedVersion` makes it a compare-and-set (undefined row = stale). */
  async update(tx: Db, id: string, patch: MenuPatch, at: string, expectedVersion?: number): Promise<MenuRow | undefined> {
    const [row] = await tx
      .update(menuItems)
      .set({ ...patch, version: sql`${menuItems.version} + 1`, updatedAt: at })
      .where(and(eq(menuItems.id, id), expectedVersion === undefined ? undefined : eq(menuItems.version, expectedVersion)))
      .returning();
    return row;
  }

  async delete(tx: Tx, ids: string[]): Promise<void> {
    if (ids.length) await tx.delete(menuItems).where(inArray(menuItems.id, ids));
  }

  /** New positions (without a version bump: order is not an edit of the dish). */
  async setPositions(tx: Tx, positions: Map<string, number>): Promise<void> {
    for (const [id, position] of positions) await tx.update(menuItems).set({ position }).where(eq(menuItems.id, id));
  }

  /** Display name of a user for "stopped by". */
  async userName(userId: string, db: Db = this.db): Promise<string> {
    const [u] = await db
      .select({ name: sql<string>`coalesce(nullif(trim(${users.displayName}), ''), nullif(trim(${users.firstName} || ' ' || ${users.lastName}), ''), ${users.email})` })
      .from(users)
      .where(eq(users.id, userId));
    return u?.name ?? '';
  }

  /** Dishes whose stop time has come, locked for the job (skips rows another instance is handling). */
  async dueStops(tx: Tx, now: string): Promise<MenuRow[]> {
    return tx
      .select()
      .from(menuItems)
      .where(and(eq(menuItems.stopped, true), lte(menuItems.stoppedUntil, now)))
      .for('update', { skipLocked: true });
  }
}
