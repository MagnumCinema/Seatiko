import { randomUUID } from 'node:crypto';
import { Global, Injectable, Module } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, inArray, isNotNull, lt, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import { orders, reservations, reservationTables, sessions, tables, waitlistEntries } from '../../database/schema/index.js';

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/** A table marked for cleaning becomes free again after this long. */
export const CLEANING_MINUTES = 10;

/** Booking statuses that still expect the guest (and hold their tables). */
const EXPECTED = ['PENDING', 'CONFIRMED', 'CHECKED_IN'];

/** What a table shows; exported for tests of the rule. */
export type TableFacts = {
  session?: { reservationId: string | null; startedAt: string };
  cleaningSince: string | null;
  /** Called from the waitlist to this table (READY entry). */
  heldSince?: string | null;
  nextBooking?: { id: string; reservedFor: string };
};
export type LiveState = {
  status: 'FREE' | 'RESERVED' | 'OCCUPIED' | 'CLEANING';
  occupiedSince: string | null;
  reservedFor: string | null;
  reservationId: string | null;
  cleaningSince: string | null;
};

/**
 * The live state of a table from the facts (APP_LOGIC §6), in this order: someone sits there (an
 * active session) → OCCUPIED; staff are cleaning it (less than CLEANING_MINUTES ago) → CLEANING;
 * a waitlist guest was called to it → RESERVED; it has an upcoming booking whose guest has not sat
 * down yet → RESERVED for the nearest one; otherwise FREE.
 */
export function liveState(f: TableFacts, now: Date): LiveState {
  if (f.session) return { status: 'OCCUPIED', occupiedSince: f.session.startedAt, reservedFor: null, reservationId: f.session.reservationId, cleaningSince: null };
  if (f.cleaningSince && new Date(f.cleaningSince).getTime() + CLEANING_MINUTES * 60_000 > now.getTime()) {
    return { status: 'CLEANING', occupiedSince: null, reservedFor: null, reservationId: null, cleaningSince: f.cleaningSince };
  }
  if (f.heldSince !== undefined) return { status: 'RESERVED', occupiedSince: null, reservedFor: f.heldSince, reservationId: null, cleaningSince: null };
  if (f.nextBooking) return { status: 'RESERVED', occupiedSince: null, reservedFor: f.nextBooking.reservedFor, reservationId: f.nextBooking.id, cleaningSince: null };
  return { status: 'FREE', occupiedSince: null, reservedFor: null, reservationId: null, cleaningSince: null };
}

/**
 * The only writer of a table's live state. Callers change the facts (a booking, a session, a
 * waitlist call, cleaning) in their transaction, then call refresh for the tables involved.
 */
@Injectable()
export class TableStateRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** Recomputes and stores the live state of these tables (inside the caller's transaction). */
  async refresh(tx: Tx, tableIds: string[], now: Date): Promise<void> {
    const ids = [...new Set(tableIds.filter(Boolean))];
    if (!ids.length) return;
    const nowIso = now.toISOString();
    const rows = await tx.select({ id: tables.id, cleaningSince: tables.cleaningSince }).from(tables).where(inArray(tables.id, ids)).orderBy(asc(tables.id)).for('update');
    const active = await tx
      .select({ tableId: sessions.tableId, reservationId: sessions.reservationId, startedAt: sessions.startedAt })
      .from(sessions)
      .where(and(inArray(sessions.tableId, ids), eq(sessions.status, 'ACTIVE')))
      .orderBy(desc(sessions.startedAt));
    // A booking seated at one of its tables occupies all of them.
    const seatedHolds = await tx
      .select({ tableId: reservationTables.tableId, reservationId: sessions.reservationId, startedAt: sessions.startedAt })
      .from(reservationTables)
      .innerJoin(sessions, and(eq(sessions.reservationId, reservationTables.reservationId), eq(sessions.status, 'ACTIVE')))
      .where(and(inArray(reservationTables.tableId, ids), eq(reservationTables.active, true)));
    const holds = await tx
      .select({ tableId: waitlistEntries.tableId, notifiedAt: waitlistEntries.notifiedAt })
      .from(waitlistEntries)
      .where(and(inArray(waitlistEntries.tableId, ids), eq(waitlistEntries.status, 'READY')));
    // Upcoming bookings still expecting their guest: active block not over, nobody seated for them yet.
    const upcoming = await tx
      .select({ tableId: reservationTables.tableId, id: reservations.id, reservedFor: reservations.reservedFor })
      .from(reservationTables)
      .innerJoin(reservations, eq(reservations.id, reservationTables.reservationId))
      .where(
        and(
          inArray(reservationTables.tableId, ids),
          eq(reservationTables.active, true),
          inArray(reservations.status, EXPECTED),
          sql`upper(${reservationTables.blocks}) > ${nowIso}`,
          sql`not exists (select 1 from ${sessions} s where s.reservation_id = ${reservations.id})`,
        ),
      )
      .orderBy(asc(reservations.reservedFor));
    for (const row of rows) {
      const session = active.find((s) => s.tableId === row.id) ?? seatedHolds.find((s) => s.tableId === row.id);
      const hold = holds.find((h) => h.tableId === row.id);
      const next = upcoming.find((u) => u.tableId === row.id);
      const state = liveState({ session, cleaningSince: row.cleaningSince, heldSince: hold ? hold.notifiedAt : undefined, nextBooking: next }, now);
      await tx.update(tables).set(state).where(eq(tables.id, row.id));
    }
  }

  /** Someone sits at the table now: a session (guest '' = a walk-in without the app); a booking's guest is checked in. */
  async seat(tx: Tx, s: { id?: string; venueId: string; tableId: string; userId: string; reservationId: string | null }, now: Date): Promise<string> {
    const id = s.id ?? randomUUID();
    const at = now.toISOString();
    await tx.insert(sessions).values({ id, userId: s.userId, venueId: s.venueId, tableId: s.tableId, reservationId: s.reservationId, status: 'ACTIVE', startedAt: at });
    if (s.reservationId) {
      await tx.update(reservations).set({ status: 'CHECKED_IN', updatedAt: at }).where(eq(reservations.id, s.reservationId));
      // The booking's preorder now belongs to the table session.
      await tx.update(orders).set({ sessionId: id }).where(and(eq(orders.preorder, true), eq(orders.reservationId, s.reservationId), eq(orders.sessionId, '')));
    }
    return id;
  }

  /**
   * The guests left: closes the table's active sessions, and a booking seated in them stops
   * holding its tables for the rest of its window (they may be booked again).
   */
  async vacate(tx: Tx, tableId: string, now: Date): Promise<string[]> {
    const closed = await tx
      .update(sessions)
      .set({ status: 'CLOSED', closedAt: now.toISOString() })
      .where(and(eq(sessions.tableId, tableId), eq(sessions.status, 'ACTIVE')))
      .returning({ reservationId: sessions.reservationId });
    const seated = closed.map((c) => c.reservationId).filter((id): id is string => Boolean(id));
    // This table also stops being held by a booking seated at another of its tables.
    await tx
      .update(reservationTables)
      .set({ active: false })
      .where(
        and(
          eq(reservationTables.tableId, tableId),
          sql`${reservationTables.reservationId} in (select reservation_id from ${sessions} where status = 'ACTIVE' and reservation_id is not null)`,
        ),
      );
    return [tableId, ...(await this.releaseBookings(tx, seated))];
  }

  /**
   * Is a booking's guest due at this table now: its window has started (or starts within `leadMin`,
   * the venue's release_before_min for walk-ins) and nobody sat down for it yet.
   */
  async bookingDue(tx: Tx, tableId: string, now: Date, leadMin: number): Promise<boolean> {
    const [row] = await tx
      .select({ id: reservations.id })
      .from(reservationTables)
      .innerJoin(reservations, eq(reservations.id, reservationTables.reservationId))
      .where(
        and(
          eq(reservationTables.tableId, tableId),
          eq(reservationTables.active, true),
          inArray(reservations.status, EXPECTED),
          sql`lower(${reservationTables.blocks}) <= ${new Date(now.getTime() + leadMin * 60_000).toISOString()}`,
          sql`upper(${reservationTables.blocks}) > ${now.toISOString()}`,
          sql`not exists (select 1 from ${sessions} s where s.reservation_id = ${reservations.id})`,
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  /** The booking no longer holds its tables; returns those tables (to refresh). */
  async releaseBookings(tx: Tx, reservationIds: string[]): Promise<string[]> {
    if (!reservationIds.length) return [];
    const rows = await tx
      .update(reservationTables)
      .set({ active: false })
      .where(inArray(reservationTables.reservationId, reservationIds))
      .returning({ tableId: reservationTables.tableId });
    return rows.map((r) => r.tableId);
  }

  /** Tables a booking holds or held. */
  async tablesOf(tx: Tx, reservationId: string): Promise<string[]> {
    const rows = await tx.select({ tableId: reservationTables.tableId }).from(reservationTables).where(eq(reservationTables.reservationId, reservationId));
    return rows.map((r) => r.tableId);
  }

  async setCleaning(tx: Tx, tableId: string, since: Date | null): Promise<void> {
    await tx
      .update(tables)
      .set({ cleaningSince: since ? since.toISOString() : null })
      .where(eq(tables.id, tableId));
  }

  /** Is someone seated for this booking (now or earlier)? */
  async seatedFor(tx: Tx, reservationId: string): Promise<boolean> {
    const [row] = await tx.select({ id: sessions.id }).from(sessions).where(eq(sessions.reservationId, reservationId)).limit(1);
    return Boolean(row);
  }

  /** The table's active session, if any. */
  async activeSession(tx: Tx, tableId: string) {
    const [row] = await tx.select().from(sessions).where(and(eq(sessions.tableId, tableId), eq(sessions.status, 'ACTIVE'))).limit(1);
    return row;
  }

  /** Tables whose cleaning time is over (the job frees them). */
  async cleaningDone(cutoff: Date): Promise<string[]> {
    const rows = await this.db
      .select({ id: tables.id })
      .from(tables)
      .where(and(isNotNull(tables.cleaningSince), lt(tables.cleaningSince, cutoff.toISOString())));
    return rows.map((r) => r.id);
  }

  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }
}

/** Live table state, used by bookings, the floor (QR, staff) and the waitlist. */
@Global()
@Module({ providers: [TableStateRepository], exports: [TableStateRepository] })
export class TableStateModule {}
