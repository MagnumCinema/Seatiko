import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, gt, gte, inArray, lt, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Database } from '../../database/database.module.js';
import { reservations, sessions, staffMembers, tables, users, waiterCalls } from '../../database/schema/index.js';
import type { FloorListFilter } from './domain/order-flow.js';

export type SessionRow = typeof sessions.$inferSelect;
export type WaiterCallRow = typeof waiterCalls.$inferSelect;
/** A call with its table number and the name of who took it (BACKEND_TASKS №52). */
export type StaffCallRow = WaiterCallRow & { tableNumber: number | null; acceptedByName: string | null };

const acceptor = alias(users, 'acceptor');
const acceptorMember = alias(staffMembers, 'acceptor_member');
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

  /** Moves a call on only from one of `from` (so two waiters cannot both take it); undefined when it had moved already. */
  async moveCall(id: string, from: string[], patch: Partial<typeof waiterCalls.$inferInsert>): Promise<WaiterCallRow | undefined> {
    const [row] = await this.db
      .update(waiterCalls)
      .set(patch)
      .where(and(eq(waiterCalls.id, id), inArray(waiterCalls.status, from)))
      .returning();
    return row;
  }

  /**
   * Calls of a venue, newest first, with the table number and who took them (their name in the team,
   * else on the account): open ones and those done in the day, as the filter says.
   */
  async staffCalls(venueId: string, f: FloorListFilter = { open: true, closed: true }): Promise<StaffCallRow[]> {
    const doneAt = sql`coalesce(${waiterCalls.doneAt}, ${waiterCalls.updatedAt})`;
    const open = f.open ? inArray(waiterCalls.status, ['PENDING', 'ACCEPTED']) : undefined;
    const done = f.closed
      ? and(eq(waiterCalls.status, 'DONE'), f.dayStart ? gte(doneAt, f.dayStart.toISOString()) : undefined, f.dayEnd ? lt(doneAt, f.dayEnd.toISOString()) : undefined)
      : undefined;
    const status = f.open && f.closed && !f.dayStart ? undefined : or(open, done);
    return this.selectCalls(and(eq(waiterCalls.venueId, venueId), status, f.updatedSince ? gt(waiterCalls.updatedAt, f.updatedSince.toISOString()) : undefined));
  }

  private async selectCalls(where: ReturnType<typeof and>): Promise<StaffCallRow[]> {
    const rows = await this.db
      .select({
        call: waiterCalls,
        tableNumber: tables.number,
        memberName: acceptorMember.name,
        displayName: acceptor.displayName,
        firstName: acceptor.firstName,
        lastName: acceptor.lastName,
        email: acceptor.email,
      })
      .from(waiterCalls)
      .leftJoin(tables, eq(tables.id, waiterCalls.tableId))
      .leftJoin(acceptor, eq(acceptor.id, waiterCalls.acceptedBy))
      .leftJoin(acceptorMember, and(eq(acceptorMember.venueId, waiterCalls.venueId), eq(acceptorMember.userId, waiterCalls.acceptedBy), sql`${waiterCalls.acceptedBy} <> ''`))
      .where(where)
      .orderBy(desc(waiterCalls.createdAt));
    return rows.map((r) => ({
      ...r.call,
      tableNumber: r.tableNumber,
      acceptedByName: r.call.acceptedBy
        ? r.memberName?.trim() || r.displayName?.trim() || `${r.firstName ?? ''} ${r.lastName ?? ''}`.trim() || r.email || null
        : null,
    }));
  }

  async staffCall(id: string): Promise<StaffCallRow | undefined> {
    return (await this.selectCalls(eq(waiterCalls.id, id)))[0];
  }
}
