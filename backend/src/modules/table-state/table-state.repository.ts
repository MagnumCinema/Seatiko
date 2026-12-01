import { randomUUID } from 'node:crypto';
import { Global, Injectable, Module } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, inArray, isNotNull, lt, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import { orders, reservations, reservationTables, sessions, tables, venues, waitlistEntries } from '../../database/schema/index.js';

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
  /** The venue's release_before_min: the table turns RESERVED this long before its booking (0 = at the booking time). */
  releaseBeforeMin?: number;
};

const MIN = 60_000;

/**
 * When a walk-in at the table must leave for its next booking (APP_LOGIC §5.3): the booking time,
 * or the later arrival its guest announced, minus the venue's release_before_min.
 */
export function walkInReleaseBy(next: { reservedFor: string; expectedArrival?: string | null }, releaseBeforeMin: number): Date {
  const at = Math.max(new Date(next.reservedFor).getTime(), next.expectedArrival ? new Date(next.expectedArrival).getTime() : 0);
  return new Date(at - releaseBeforeMin * MIN);
}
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
 * a waitlist guest was called to it → RESERVED; its nearest booking whose guest has not sat down is
 * due (from release_before_min before it, BACKEND_TASKS №43) → RESERVED for it; otherwise FREE —
 * walk-ins may sit until that release time.
 */
export function liveState(f: TableFacts, now: Date): LiveState {
  if (f.session) return { status: 'OCCUPIED', occupiedSince: f.session.startedAt, reservedFor: null, reservationId: f.session.reservationId, cleaningSince: null };
  if (f.cleaningSince && new Date(f.cleaningSince).getTime() + CLEANING_MINUTES * 60_000 > now.getTime()) {
    return { status: 'CLEANING', occupiedSince: null, reservedFor: null, reservationId: null, cleaningSince: f.cleaningSince };
  }
  if (f.heldSince !== undefined) return { status: 'RESERVED', occupiedSince: null, reservedFor: f.heldSince, reservationId: null, cleaningSince: null };
  if (f.nextBooking && now.getTime() >= new Date(f.nextBooking.reservedFor).getTime() - (f.releaseBeforeMin ?? 0) * MIN) {
    return { status: 'RESERVED', occupiedSince: null, reservedFor: f.nextBooking.reservedFor, reservationId: f.nextBooking.id, cleaningSince: null };
  }
  return { status: 'FREE', occupiedSince: null, reservedFor: null, reservationId: null, cleaningSince: null };
}

/**
 * The only writer of a table's live state. Callers change the facts (a booking, a session, a
 * waitlist call, cleaning) in their transaction, then call refresh for the tables involved.
 */
@Injectable()
export class TableStateRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /**
   * Recomputes and stores the live state of these tables (inside the caller's transaction), and the
   * release time of walk-ins sitting there. Returns the walk-ins whose release time moved later (their
   * booked guest announced a late arrival), to tell them they may stay longer.
   */
  async refresh(tx: Tx, tableIds: string[], now: Date): Promise<Array<{ userId: string; venueId: string; releaseBy: string }>> {
    const ids = [...new Set(tableIds.filter(Boolean))];
    if (!ids.length) return [];
    const nowIso = now.toISOString();
    const rows = await tx
      .select({ id: tables.id, cleaningSince: tables.cleaningSince, releaseBeforeMin: venues.releaseBeforeMin })
      .from(tables)
      .innerJoin(venues, eq(venues.id, tables.venueId))
      .where(inArray(tables.id, ids))
      .orderBy(asc(tables.id))
      .for('update', { of: tables });
    const active = await tx
      .select({ id: sessions.id, tableId: sessions.tableId, reservationId: sessions.reservationId, startedAt: sessions.startedAt, userId: sessions.userId, venueId: sessions.venueId, releaseBy: sessions.releaseBy })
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
      .select({ tableId: reservationTables.tableId, id: reservations.id, reservedFor: reservations.reservedFor, expectedArrival: reservations.expectedArrival })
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
    const extended: Array<{ userId: string; venueId: string; releaseBy: string }> = [];
    for (const row of rows) {
      const session = active.find((s) => s.tableId === row.id) ?? seatedHolds.find((s) => s.tableId === row.id);
      const hold = holds.find((h) => h.tableId === row.id);
      const next = upcoming.find((u) => u.tableId === row.id);
      const state = liveState({ session, cleaningSince: row.cleaningSince, heldSince: hold ? hold.notifiedAt : undefined, nextBooking: next, releaseBeforeMin: row.releaseBeforeMin }, now);
      await tx.update(tables).set(state).where(eq(tables.id, row.id));
      // Walk-ins (sessions without a booking) at this table must leave for its next booking.
      for (const w of active.filter((s) => s.tableId === row.id && !s.reservationId)) {
        const releaseBy = next ? walkInReleaseBy(next, row.releaseBeforeMin).toISOString() : null;
        const before = w.releaseBy ? new Date(w.releaseBy).getTime() : null;
        const after = releaseBy ? new Date(releaseBy).getTime() : null;
        if (before === after) continue;
        const later = after !== null && (before === null || after > before);
        await tx
          .update(sessions)
          .set({ releaseBy, ...(later ? { releaseAlertedAt: null } : {}) })
          .where(eq(sessions.id, w.id));
        if (later && before !== null && w.userId && releaseBy) extended.push({ userId: w.userId, venueId: w.venueId, releaseBy });
      }
    }
    return extended;
  }

  /**
   * Tables whose stored state is behind the clock: FREE while their next booking became due
   * (release_before_min before it), or RESERVED for a booking not due yet or no longer expected.
   */
  async dueToReserve(now: Date): Promise<string[]> {
    const at = now.toISOString();
    const rows = await this.db.execute<{ table_id: string }>(sql`
      select distinct rt.table_id from ${reservationTables} rt
      join ${reservations} r on r.id = rt.reservation_id
      join ${tables} t on t.id = rt.table_id
      join ${venues} v on v.id = r.venue_id
      where rt.active and r.status in ('PENDING', 'CONFIRMED', 'CHECKED_IN')
        and upper(rt.blocks) > ${at}
        and r.reserved_for - make_interval(mins => v.release_before_min) <= ${at}
        and t.status = 'FREE'
        and not exists (select 1 from ${sessions} s where s.reservation_id = r.id)
      union
      select t.id from ${tables} t
      join ${reservations} r on r.id = t.reservation_id
      join ${venues} v on v.id = t.venue_id
      where t.status = 'RESERVED'
        and (r.reserved_for - make_interval(mins => v.release_before_min) > ${at}
             or r.status not in ('PENDING', 'CONFIRMED', 'CHECKED_IN'))
      limit 500`);
    return rows.rows.map((r) => r.table_id);
  }

  /** Walk-in sessions whose release time came and staff were not told yet. */
  releaseAlertsDue(now: Date) {
    return this.db
      .select({ id: sessions.id, venueId: sessions.venueId, tableId: sessions.tableId, releaseBy: sessions.releaseBy })
      .from(sessions)
      .where(and(eq(sessions.status, 'ACTIVE'), isNotNull(sessions.releaseBy), lt(sessions.releaseBy, now.toISOString()), sql`${sessions.releaseAlertedAt} is null`, sql`${sessions.reservationId} is null`));
  }

  async markReleaseAlerted(sessionId: string, at: Date): Promise<boolean> {
    const rows = await this.db
      .update(sessions)
      .set({ releaseAlertedAt: at.toISOString() })
      .where(and(eq(sessions.id, sessionId), sql`${sessions.releaseAlertedAt} is null`))
      .returning({ id: sessions.id });
    return rows.length > 0;
  }

  /** The guest's own booking holding this table that is still ahead today (seated early when the table is free). */
  async ownBooking(tx: Tx, userId: string, tableId: string, now: Date): Promise<{ id: string } | undefined> {
    const [row] = await tx
      .select({ id: reservations.id })
      .from(reservationTables)
      .innerJoin(reservations, eq(reservations.id, reservationTables.reservationId))
      .where(
        and(
          eq(reservationTables.tableId, tableId),
          eq(reservationTables.active, true),
          eq(reservations.userId, userId),
          inArray(reservations.status, ['CONFIRMED', 'CHECKED_IN']),
          sql`upper(${reservationTables.blocks}) > ${now.toISOString()}`,
          sql`${reservations.reservedFor} <= ${new Date(now.getTime() + 12 * 3600_000).toISOString()}`,
          sql`not exists (select 1 from ${sessions} s where s.reservation_id = ${reservations.id})`,
        ),
      )
      .orderBy(asc(reservations.reservedFor))
      .limit(1);
    return row;
  }

  /** Someone sits at the table now: a session (guest '' = a walk-in without the app); a booking's guest is checked in. */
  async seat(tx: Tx, s: { id?: string; venueId: string; tableId: string; userId: string; reservationId: string | null }, now: Date): Promise<string> {
    const id = s.id ?? randomUUID();
    const at = now.toISOString();
    await tx.insert(sessions).values({ id, userId: s.userId, venueId: s.venueId, tableId: s.tableId, reservationId: s.reservationId, status: 'ACTIVE', startedAt: at });
    if (s.reservationId) {
      await tx
        .update(reservations)
        .set({ status: 'CHECKED_IN', seatedAt: sql`coalesce(${reservations.seatedAt}, ${at}::timestamptz)`, updatedAt: at })
        .where(eq(reservations.id, s.reservationId));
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
