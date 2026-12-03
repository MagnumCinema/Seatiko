import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, gte, inArray, lt, or } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import { reservations, sessions, tables, users, waiterCalls } from '../../database/schema/index.js';

export type SessionRow = typeof sessions.$inferSelect;
export type WaiterCallRow = typeof waiterCalls.$inferSelect;
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
export type Db = Database | Tx;

/** Table sessions (QR), waiter calls and the live table state they change. */
@Injectable()
export class FloorRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  async session(id: string, db: Db = this.db): Promise<SessionRow | undefined> {
    const [row] = await db.select().from(sessions).where(eq(sessions.id, id));
    return row;
  }

  async lockSession(tx: Tx, id: string): Promise<SessionRow | undefined> {
    const [row] = await tx.select().from(sessions).where(eq(sessions.id, id)).for('update');
    return row;
  }


  async updateSession(tx: Tx, id: string, patch: Partial<typeof sessions.$inferInsert>): Promise<SessionRow> {
    const [row] = await tx.update(sessions).set(patch).where(eq(sessions.id, id)).returning();
    return row;
  }

  async activeSessionOf(tableId: string): Promise<SessionRow | undefined> {
    const [row] = await this.db.select().from(sessions).where(and(eq(sessions.tableId, tableId), eq(sessions.status, 'ACTIVE'))).orderBy(desc(sessions.startedAt)).limit(1);
    return row;
  }

  async table(id: string) {
    const [row] = await this.db.select().from(tables).where(eq(tables.id, id));
    return row;
  }

  async lockTable(tx: Tx, id: string) {
    const [row] = await tx.select().from(tables).where(eq(tables.id, id)).for('update');
    return row;
  }


  async lockReservation(tx: Tx, id: string) {
    const [row] = await tx.select().from(reservations).where(eq(reservations.id, id)).for('update');
    return row;
  }



  async insertCall(row: typeof waiterCalls.$inferInsert): Promise<WaiterCallRow> {
    const [created] = await this.db.insert(waiterCalls).values(row).returning();
    return created;
  }

  async call(id: string): Promise<WaiterCallRow | undefined> {
    const [row] = await this.db.select().from(waiterCalls).where(eq(waiterCalls.id, id));
    return row;
  }

  /** Moves a call on, only from the status it was read in (a second waiter gets nothing back). */
  async moveCall(id: string, from: string[], patch: Partial<typeof waiterCalls.$inferInsert>): Promise<WaiterCallRow | undefined> {
    const [row] = await this.db
      .update(waiterCalls)
      .set(patch)
      .where(and(eq(waiterCalls.id, id), inArray(waiterCalls.status, from)))
      .returning();
    return row;
  }

  /** A venue's waiter calls, newest first; `statuses` narrows them, `range` keeps those made or done within it. */
  callsOf(venueId: string, statuses?: string[], range?: { from: Date; to: Date }): Promise<WaiterCallRow[]> {
    const touched = range
      ? or(
          and(gte(waiterCalls.createdAt, range.from.toISOString()), lt(waiterCalls.createdAt, range.to.toISOString())),
          and(gte(waiterCalls.doneAt, range.from.toISOString()), lt(waiterCalls.doneAt, range.to.toISOString())),
        )
      : undefined;
    return this.db
      .select()
      .from(waiterCalls)
      .where(and(eq(waiterCalls.venueId, venueId), statuses ? inArray(waiterCalls.status, statuses) : undefined, touched))
      .orderBy(desc(waiterCalls.createdAt));
  }

  /** Numbers of these tables. */
  async tableNumbers(tableIds: string[]): Promise<Map<string, number>> {
    const ids = [...new Set(tableIds.filter(Boolean))];
    if (!ids.length) return new Map();
    const rows = await this.db.select({ id: tables.id, number: tables.number }).from(tables).where(inArray(tables.id, ids));
    return new Map(rows.map((r) => [r.id, r.number]));
  }

  /** The table of each order: its QR session's table, else the main table of its preorder's booking. */
  async orderTables(list: Array<{ id: string; sessionId: string; reservationId: string }>): Promise<Map<string, string>> {
    const sessionIds = [...new Set(list.map((o) => o.sessionId).filter(Boolean))];
    const reservationIds = [...new Set(list.map((o) => o.reservationId).filter(Boolean))];
    const [bySession, byReservation] = await Promise.all([
      sessionIds.length ? this.db.select({ id: sessions.id, tableId: sessions.tableId }).from(sessions).where(inArray(sessions.id, sessionIds)) : [],
      reservationIds.length ? this.db.select({ id: reservations.id, tableId: reservations.tableId }).from(reservations).where(inArray(reservations.id, reservationIds)) : [],
    ]);
    const session = new Map(bySession.map((s) => [s.id, s.tableId]));
    const booking = new Map(byReservation.map((r) => [r.id, r.tableId]));
    const out = new Map<string, string>();
    for (const o of list) {
      const tableId = session.get(o.sessionId) || booking.get(o.reservationId);
      if (tableId) out.set(o.id, tableId);
    }
    return out;
  }

  /** Display names of staff accounts (who accepted a call). */
  async userNames(ids: string[]): Promise<Array<{ id: string; displayName: string; firstName: string; lastName: string }>> {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return [];
    return this.db.select({ id: users.id, displayName: users.displayName, firstName: users.firstName, lastName: users.lastName }).from(users).where(inArray(users.id, unique));
  }
}
