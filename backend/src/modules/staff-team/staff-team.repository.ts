import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, gte, inArray, ne, or, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import { type LocalizedString, shiftPatterns, staffMembers, users, venues, workShifts } from '../../database/schema/index.js';

/** The database or a transaction on it. */
export type Tx = Pick<Database, 'select' | 'insert' | 'update' | 'delete' | 'execute'>;

export type MemberRow = typeof staffMembers.$inferSelect;
export type ShiftRow = typeof workShifts.$inferSelect;
export type UserRow = typeof users.$inferSelect;
export type PatternRow = typeof shiftPatterns.$inferSelect;

/** Venue team and its work schedule. */
@Injectable()
export class StaffTeamRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async userByEmail(email: string): Promise<UserRow | undefined> {
    const [row] = await this.db.select().from(users).where(sql`lower(${users.email}) = lower(${email})`);
    return row;
  }

  async user(id: string): Promise<UserRow | undefined> {
    const [row] = await this.db.select().from(users).where(eq(users.id, id));
    return row;
  }

  /** Guests who join a team become staff; owners and admins keep their role. */
  async makeStaff(userId: string, at: string): Promise<void> {
    await this.db.update(users).set({ role: 'staff', updatedAt: at }).where(and(eq(users.id, userId), eq(users.role, 'guest')));
  }

  /** The address got our invitation link and the person opened it: it is theirs (BACKEND_TASKS №16). */
  async confirmEmail(userId: string, at: string): Promise<void> {
    await this.db.update(users).set({ emailVerifiedAt: at, updatedAt: at }).where(and(eq(users.id, userId), sql`${users.emailVerifiedAt} is null`));
  }

  async member(id: string): Promise<MemberRow | undefined> {
    const [row] = await this.db.select().from(staffMembers).where(eq(staffMembers.id, id));
    return row;
  }

  async insertMember(row: typeof staffMembers.$inferInsert): Promise<MemberRow> {
    const [created] = await this.db.insert(staffMembers).values(row).returning();
    return created;
  }

  async updateMember(id: string, patch: Partial<typeof staffMembers.$inferInsert>): Promise<MemberRow> {
    const [row] = await this.db.update(staffMembers).set(patch).where(eq(staffMembers.id, id)).returning();
    return row;
  }

  async deleteMember(id: string): Promise<void> {
    await this.db.delete(staffMembers).where(eq(staffMembers.id, id));
  }

  /** The membership of this e-mail in the venue, if any (one per e-mail, BACKEND_TASKS №44). */
  async memberByEmail(venueId: string, email: string): Promise<MemberRow | undefined> {
    const [row] = await this.db
      .select()
      .from(staffMembers)
      .where(and(eq(staffMembers.venueId, venueId), sql`lower(${staffMembers.email}) = ${email.toLowerCase()}`))
      .limit(1);
    return row;
  }

  /** The invitation behind a link (BACKEND_TASKS №15), by the SHA-256 of its token. */
  async memberByInviteHash(hash: string): Promise<MemberRow | undefined> {
    if (!hash) return undefined;
    const [row] = await this.db.select().from(staffMembers).where(eq(staffMembers.inviteTokenHash, hash));
    return row;
  }

  /** A person's membership in a venue: linked to the account, or invited by its e-mail. */
  async memberOf(venueId: string, user: { id: string; email: string }): Promise<MemberRow | undefined> {
    const [row] = await this.db
      .select()
      .from(staffMembers)
      .where(and(eq(staffMembers.venueId, venueId), or(eq(staffMembers.userId, user.id), sql`lower(${staffMembers.email}) = lower(${user.email})`)))
      .limit(1);
    return row;
  }

  /** The venue's name in every language, undefined for an unknown venue. */
  async venueName(venueId: string): Promise<LocalizedString | undefined> {
    const [row] = await this.db.select({ name: venues.name }).from(venues).where(eq(venues.id, venueId));
    return row?.name;
  }

  /**
   * Removes or deactivates a member and, unless kept, their shifts from `fromDay` on, in one transaction.
   * Past shifts stay for history and pay. Returns how many shifts went.
   */
  async retire(id: string, mode: 'delete' | 'deactivate', fromDay: string, dropShifts: boolean): Promise<{ member?: MemberRow; deletedShifts: number }> {
    return this.db.transaction(async (tx) => {
      const gone = dropShifts ? await tx.delete(workShifts).where(and(eq(workShifts.staffId, id), gte(workShifts.date, fromDay))).returning({ id: workShifts.id }) : [];
      if (mode === 'delete') {
        await tx.delete(staffMembers).where(eq(staffMembers.id, id));
        return { deletedShifts: gone.length };
      }
      const [member] = await tx.update(staffMembers).set({ status: 'REVOKED', onShift: false }).where(eq(staffMembers.id, id)).returning();
      return { member, deletedShifts: gone.length };
    });
  }

  /** The team with display names of linked accounts. */
  team(venueId: string) {
    return this.db
      .select({ m: staffMembers, displayName: users.displayName })
      .from(staffMembers)
      .leftJoin(users, eq(users.id, staffMembers.userId))
      .where(eq(staffMembers.venueId, venueId));
  }

  /** Memberships of a user (by id or invited email). */
  membershipsOf(user: { id: string; email: string }): Promise<MemberRow[]> {
    return this.db
      .select()
      .from(staffMembers)
      .where(or(eq(staffMembers.userId, user.id), sql`lower(${staffMembers.email}) = lower(${user.email})`));
  }

  async shift(id: string): Promise<ShiftRow | undefined> {
    const [row] = await this.db.select().from(workShifts).where(eq(workShifts.id, id));
    return row;
  }

  /** Pending or confirmed shifts of a staff member on a day (for overlap checks). */
  activeShiftsOn(venueId: string, staffId: string, date: string, exceptId = ''): Promise<ShiftRow[]> {
    return this.db
      .select()
      .from(workShifts)
      .where(
        and(
          eq(workShifts.venueId, venueId),
          eq(workShifts.staffId, staffId),
          eq(workShifts.date, date),
          inArray(workShifts.status, ['PENDING', 'CONFIRMED']),
          ne(workShifts.id, exceptId),
        ),
      );
  }

  shiftsOf(venueId: string, role?: string): Promise<ShiftRow[]> {
    return this.db
      .select()
      .from(workShifts)
      .where(and(eq(workShifts.venueId, venueId), role ? sql`lower(${workShifts.role}) = lower(${role})` : undefined))
      .orderBy(asc(workShifts.date), asc(workShifts.startTime));
  }

  shiftsOfMembers(memberIds: string[]): Promise<ShiftRow[]> {
    if (!memberIds.length) return Promise.resolve([]);
    return this.db.select().from(workShifts).where(inArray(workShifts.staffId, memberIds)).orderBy(asc(workShifts.date), asc(workShifts.startTime));
  }

  async insertShift(row: typeof workShifts.$inferInsert, db: Tx = this.db): Promise<ShiftRow> {
    const [created] = await db.insert(workShifts).values(row).returning();
    return created;
  }

  async updateShift(id: string, patch: Partial<typeof workShifts.$inferInsert>, db: Tx = this.db): Promise<ShiftRow> {
    const [row] = await db.update(workShifts).set(patch).where(eq(workShifts.id, id)).returning();
    return row;
  }

  /** Runs `fn` in a transaction holding a lock on one person, so two checks cannot both pass (№30). */
  personLocked<T>(personKey: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`shift-person:${personKey}`}))`);
      return fn(tx);
    });
  }

  /** Every membership of the same person (by account, else e-mail), in all venues, except deactivated ones. */
  async personMemberIds(m: Pick<MemberRow, 'id' | 'userId' | 'email'>, db: Tx = this.db): Promise<string[]> {
    const rows = await db
      .select({ id: staffMembers.id })
      .from(staffMembers)
      .where(and(ne(staffMembers.status, 'REVOKED'), or(m.userId ? eq(staffMembers.userId, m.userId) : sql`false`, sql`lower(${staffMembers.email}) = ${m.email.toLowerCase()}`)));
    return [...new Set([m.id, ...rows.map((r) => r.id)])];
  }

  /** Shifts that hold these memberships' time from `from` to `to` (a swap request still does). */
  shiftsAround(staffIds: string[], from: string, to: string, exceptId = '', statuses = ['PENDING', 'CONFIRMED', 'SWAP_REQUESTED'], db: Tx = this.db): Promise<ShiftRow[]> {
    return db
      .select()
      .from(workShifts)
      .where(and(inArray(workShifts.staffId, staffIds), gte(workShifts.date, from), sql`${workShifts.date} <= ${to}`, inArray(workShifts.status, statuses), ne(workShifts.id, exceptId)));
  }

  /** Upcoming (today and later) shifts of a member take their new role. */
  async setUpcomingShiftsRole(staffId: string, role: string, today: string): Promise<void> {
    await this.db.update(workShifts).set({ role }).where(and(eq(workShifts.staffId, staffId), gte(workShifts.date, today)));
  }

  async deleteShift(id: string): Promise<void> {
    await this.db.delete(workShifts).where(eq(workShifts.id, id));
  }

  // —— Shift series (BACKEND_TASKS №32) ——

  async insertPattern(row: typeof shiftPatterns.$inferInsert): Promise<PatternRow> {
    const [created] = await this.db.insert(shiftPatterns).values(row).returning();
    return created;
  }

  async pattern(id: string): Promise<PatternRow | undefined> {
    const [row] = await this.db.select().from(shiftPatterns).where(eq(shiftPatterns.id, id));
    return row;
  }

  patternsOf(venueId: string): Promise<PatternRow[]> {
    return this.db.select().from(shiftPatterns).where(eq(shiftPatterns.venueId, venueId)).orderBy(asc(shiftPatterns.startDate), asc(shiftPatterns.createdAt));
  }

  async updatePattern(id: string, patch: Partial<typeof shiftPatterns.$inferInsert>): Promise<PatternRow> {
    const [row] = await this.db.update(shiftPatterns).set(patch).where(eq(shiftPatterns.id, id)).returning();
    return row;
  }

  async deletePattern(id: string): Promise<void> {
    await this.db.delete(shiftPatterns).where(eq(shiftPatterns.id, id));
  }

  /** Shifts of a series from a day on (all of them without `from`). */
  patternShifts(patternId: string, from?: string): Promise<ShiftRow[]> {
    return this.db
      .select()
      .from(workShifts)
      .where(and(eq(workShifts.patternId, patternId), from ? gte(workShifts.date, from) : undefined))
      .orderBy(asc(workShifts.date), asc(workShifts.startTime));
  }

  async deleteShifts(ids: string[]): Promise<void> {
    if (ids.length) await this.db.delete(workShifts).where(inArray(workShifts.id, ids));
  }
}
