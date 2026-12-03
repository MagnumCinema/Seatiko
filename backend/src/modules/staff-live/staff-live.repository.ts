import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import { pushSubscriptions, staffMembers, tables, users, waitlistEntries, workShifts } from '../../database/schema/index.js';

export type SubscriptionRow = typeof pushSubscriptions.$inferSelect;
export type TeamMember = { userId: string; memberId: string; role: string; onShift: boolean };
export type ShiftSlot = { staffId: string; date: string; startTime: string; endTime: string };

/** Most browsers one person keeps subscribed; the oldest go first. */
export const MAX_SUBSCRIPTIONS_PER_USER = 10;
/** Failed deliveries in a row after which a subscription is dropped. */
export const MAX_PUSH_FAILURES = 5;

/** Push subscriptions and the facts deciding who on the team is told (BACKEND_TASKS №55). */
@Injectable()
export class StaffLiveRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** Saves the browser for this user (a browser that was another user's moves over); keeps the newest few. */
  async subscribe(userId: string, s: { endpoint: string; p256dh: string; auth: string; userAgent: string }, at: string): Promise<SubscriptionRow> {
    const [row] = await this.db
      .insert(pushSubscriptions)
      .values({ id: randomUUID(), userId, endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth, userAgent: s.userAgent, createdAt: at })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId, p256dh: s.p256dh, auth: s.auth, userAgent: s.userAgent, failures: 0 } })
      .returning();
    const extra = await this.db
      .select({ id: pushSubscriptions.id })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, userId))
      .orderBy(sql`${pushSubscriptions.createdAt} desc`)
      .offset(MAX_SUBSCRIPTIONS_PER_USER);
    if (extra.length) await this.db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, extra.map((e) => e.id)));
    return row;
  }

  async unsubscribe(userId: string, endpoint: string): Promise<number> {
    const gone = await this.db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint))).returning({ id: pushSubscriptions.id });
    return gone.length;
  }

  subscriptionsOf(userIds: string[]): Promise<SubscriptionRow[]> {
    if (!userIds.length) return Promise.resolve([]);
    return this.db.select().from(pushSubscriptions).where(inArray(pushSubscriptions.userId, userIds));
  }

  async delivered(id: string, at: string): Promise<void> {
    await this.db.update(pushSubscriptions).set({ lastSentAt: at, failures: 0 }).where(eq(pushSubscriptions.id, id));
  }

  /** One more failure; the subscription is dropped when the browser is gone or it failed too often. */
  async failed(id: string, gone: boolean): Promise<void> {
    if (gone) {
      await this.db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, id));
      return;
    }
    await this.db.update(pushSubscriptions).set({ failures: sql`${pushSubscriptions.failures} + 1` }).where(eq(pushSubscriptions.id, id));
    await this.db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.id, id), sql`${pushSubscriptions.failures} >= ${MAX_PUSH_FAILURES}`));
  }

  /** Active members of the venue with an account. */
  members(venueId: string): Promise<TeamMember[]> {
    return this.db
      .select({ userId: staffMembers.userId, memberId: staffMembers.id, role: staffMembers.role, onShift: staffMembers.onShift })
      .from(staffMembers)
      .where(and(eq(staffMembers.venueId, venueId), eq(staffMembers.status, 'ACTIVE'), ne(staffMembers.userId, '')));
  }

  /** Shifts of the venue on these days that are not declined (to see who works now). */
  shiftsOn(venueId: string, days: string[]): Promise<ShiftSlot[]> {
    return this.db
      .select({ staffId: workShifts.staffId, date: workShifts.date, startTime: workShifts.startTime, endTime: workShifts.endTime })
      .from(workShifts)
      .where(and(eq(workShifts.venueId, venueId), inArray(workShifts.date, days), ne(workShifts.status, 'DECLINED')));
  }

  async locales(userIds: string[]): Promise<Map<string, string>> {
    if (!userIds.length) return new Map();
    const rows = await this.db.select({ id: users.id, locale: users.locale }).from(users).where(inArray(users.id, userIds));
    return new Map(rows.map((r) => [r.id, r.locale]));
  }

  tableNumbers(ids: string[]): Promise<Array<{ id: string; number: number }>> {
    if (!ids.length) return Promise.resolve([]);
    return this.db.select({ id: tables.id, number: tables.number }).from(tables).where(inArray(tables.id, ids));
  }

  /**
   * Claims, per venue, the first waiting party a free table fits and who was not alerted yet: hosts are
   * told once per party. One UPDATE … RETURNING, so several instances never alert twice.
   */
  async claimSeatAlerts(now: string): Promise<Array<{ id: string; venueId: string; guestName: string; guests: number }>> {
    const res = await this.db.execute<{ id: string; venue_id: string; guest_name: string; guests: number }>(sql`
      update ${waitlistEntries} w set seat_alerted_at = ${now}
      where w.id in (
        select distinct on (q.venue_id) q.id from ${waitlistEntries} q
        where q.status = 'WAITING' and q.seat_alerted_at is null
          and exists (select 1 from ${tables} t where t.venue_id = q.venue_id and t.status = 'FREE' and t.seats >= q.guests)
        order by q.venue_id, q.created_at
      ) and w.seat_alerted_at is null
      returning w.id, w.venue_id, w.guest_name, w.guests`);
    return res.rows.map((r) => ({ id: r.id, venueId: r.venue_id, guestName: r.guest_name, guests: r.guests }));
  }
}
