import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import { reservations, sessions, tables, waiterCalls } from '../../database/schema/index.js';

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

  async setCallStatus(id: string, status: string): Promise<WaiterCallRow> {
    const [row] = await this.db.update(waiterCalls).set({ status }).where(eq(waiterCalls.id, id)).returning();
    return row;
  }

  callsOf(venueId: string): Promise<WaiterCallRow[]> {
    return this.db.select().from(waiterCalls).where(eq(waiterCalls.venueId, venueId)).orderBy(desc(waiterCalls.createdAt));
  }
}
