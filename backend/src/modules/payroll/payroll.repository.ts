import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, gte, inArray, lte, ne, or, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import {
  applications,
  orders,
  payAdjustments,
  payPeriods,
  payRules,
  reservations,
  staffMembers,
  taxRates,
  venueDailyRevenue,
  venueRoles,
  venues,
  workShifts,
} from '../../database/schema/index.js';

export type PayRuleRow = typeof payRules.$inferSelect;
export type PayAdjustmentRow = typeof payAdjustments.$inferSelect;
export type PayPeriodRow = typeof payPeriods.$inferSelect;

@Injectable()
export class PayrollRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** The venue and its application: staff and shifts point at the application before publication. */
  async scope(venueId: string): Promise<{ ids: string[]; name: string }> {
    const [app] = await this.db
      .select({ id: applications.id, venueId: applications.venueId, name: applications.name })
      .from(applications)
      .where(or(eq(applications.id, venueId), eq(applications.venueId, venueId)))
      .limit(1);
    const [venue] = await this.db.select({ name: venues.name }).from(venues).where(eq(venues.id, venueId)).limit(1);
    const name = venue?.name ?? app?.name;
    return { ids: [...new Set([venueId, app?.id, app?.venueId].filter((x): x is string => Boolean(x)))], name: name?.ru || name?.ro || name?.en || venueId };
  }

  /** Role key → the venue's name for it (presets renamed, custom roles). */
  async roleNames(ids: string[]): Promise<Map<string, string>> {
    const rows = await this.db.select({ key: venueRoles.key, name: venueRoles.name }).from(venueRoles).where(inArray(venueRoles.venueId, ids));
    return new Map(rows.filter((r) => r.name.trim()).map((r) => [r.key, r.name.trim()]));
  }

  staff(ids: string[]) {
    return this.db
      .select({ id: staffMembers.id, name: staffMembers.name, email: staffMembers.email, role: staffMembers.role, userId: staffMembers.userId, status: staffMembers.status })
      .from(staffMembers)
      // Invited, active and revoked alike: anyone who worked a shift in the period is paid for it.
      .where(inArray(staffMembers.venueId, ids));
  }

  shifts(ids: string[], from: string, to: string) {
    return this.db
      .select()
      .from(workShifts)
      .where(and(inArray(workShifts.venueId, ids), gte(workShifts.date, from), lte(workShifts.date, to)));
  }

  async shift(id: string) {
    const [row] = await this.db.select().from(workShifts).where(eq(workShifts.id, id));
    return row;
  }

  async setWorked(id: string, start: string | null, end: string | null, by: string, at: string) {
    await this.db
      .update(workShifts)
      .set({ workedStart: start, workedEnd: end, workedBy: start ? by : '', workedAt: start ? at : null, updatedAt: at })
      .where(eq(workShifts.id, id));
  }

  rules(venueId: string) {
    return this.db.select().from(payRules).where(eq(payRules.venueId, venueId)).orderBy(desc(payRules.validFrom));
  }

  async insertRule(row: typeof payRules.$inferInsert): Promise<PayRuleRow> {
    const [created] = await this.db.insert(payRules).values(row).returning();
    return created;
  }

  async deleteRule(venueId: string, id: string): Promise<PayRuleRow | undefined> {
    const [gone] = await this.db.delete(payRules).where(and(eq(payRules.venueId, venueId), eq(payRules.id, id))).returning();
    return gone;
  }

  adjustments(venueId: string, from: string, to: string) {
    return this.db
      .select()
      .from(payAdjustments)
      .where(and(eq(payAdjustments.venueId, venueId), gte(payAdjustments.day, from), lte(payAdjustments.day, to)))
      .orderBy(payAdjustments.day);
  }

  async insertAdjustment(row: typeof payAdjustments.$inferInsert): Promise<PayAdjustmentRow> {
    const [created] = await this.db.insert(payAdjustments).values(row).returning();
    return created;
  }

  async adjustment(venueId: string, id: string) {
    const [row] = await this.db.select().from(payAdjustments).where(and(eq(payAdjustments.venueId, venueId), eq(payAdjustments.id, id)));
    return row;
  }

  async deleteAdjustment(id: string) {
    await this.db.delete(payAdjustments).where(eq(payAdjustments.id, id));
  }

  /** Paid orders (table and preorders) paid in [from, to). */
  sales(venueId: string, from: Date, to: Date) {
    const paidAt = sql<string>`coalesce(${orders.paidAt}, ${orders.updatedAt})`;
    return this.db
      .select({ total: orders.total, paidAt, servedBy: orders.servedBy })
      .from(orders)
      .where(and(eq(orders.venueId, venueId), eq(orders.status, 'PAID'), sql`${paidAt} >= ${from.toISOString()}`, sql`${paidAt} < ${to.toISOString()}`));
  }

  /** Guests of bookings that came, for the average check per guest. */
  async guests(venueId: string, from: Date, to: Date): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<number>`coalesce(sum(${reservations.guests}), 0)::int` })
      .from(reservations)
      .where(and(eq(reservations.venueId, venueId), eq(reservations.status, 'CHECKED_IN'), gte(reservations.reservedFor, from.toISOString()), sql`${reservations.reservedFor} < ${to.toISOString()}`));
    return row?.n ?? 0;
  }

  revenueDays(venueId: string, from: string, to: string) {
    return this.db
      .select()
      .from(venueDailyRevenue)
      .where(and(eq(venueDailyRevenue.venueId, venueId), gte(venueDailyRevenue.day, from), lte(venueDailyRevenue.day, to)))
      .orderBy(venueDailyRevenue.day);
  }

  async setRevenueDay(venueId: string, day: string, amount: number | null, note: string, by: string, at: string) {
    if (amount === null) {
      await this.db.delete(venueDailyRevenue).where(and(eq(venueDailyRevenue.venueId, venueId), eq(venueDailyRevenue.day, day)));
      return;
    }
    await this.db
      .insert(venueDailyRevenue)
      .values({ venueId, day, amount, note, updatedBy: by, updatedAt: at })
      .onConflictDoUpdate({ target: [venueDailyRevenue.venueId, venueDailyRevenue.day], set: { amount, note, updatedBy: by, updatedAt: at } });
  }

  /** Each rate's value on `day`: the newest row that applies from that day or earlier. */
  async rates(day: string): Promise<Map<string, number>> {
    const rows = await this.db.select().from(taxRates).where(lte(taxRates.validFrom, day)).orderBy(taxRates.validFrom);
    return new Map(rows.map((r) => [r.code, r.value]));
  }

  allRates() {
    return this.db.select().from(taxRates).orderBy(taxRates.code, desc(taxRates.validFrom));
  }

  periods(venueId: string) {
    return this.db.select().from(payPeriods).where(eq(payPeriods.venueId, venueId)).orderBy(desc(payPeriods.fromDay));
  }

  async period(venueId: string, id: string) {
    const [row] = await this.db.select().from(payPeriods).where(and(eq(payPeriods.venueId, venueId), eq(payPeriods.id, id)));
    return row;
  }

  async insertPeriod(row: typeof payPeriods.$inferInsert): Promise<PayPeriodRow> {
    const [created] = await this.db.insert(payPeriods).values(row).returning();
    return created;
  }

  async updatePeriod(id: string, patch: Partial<typeof payPeriods.$inferInsert>): Promise<PayPeriodRow> {
    const [row] = await this.db.update(payPeriods).set(patch).where(eq(payPeriods.id, id)).returning();
    return row;
  }

  /** A closed (locked or exported) period of the venue that contains the day, if any. */
  async closedOn(venueId: string, day: string) {
    const [row] = await this.db
      .select({ id: payPeriods.id })
      .from(payPeriods)
      .where(and(eq(payPeriods.venueId, venueId), ne(payPeriods.status, 'DRAFT'), lte(payPeriods.fromDay, day), gte(payPeriods.toDay, day)))
      .limit(1);
    return row;
  }

  /** Periods of the venue overlapping [from, to]. */
  overlapping(venueId: string, from: string, to: string) {
    return this.db
      .select({ id: payPeriods.id })
      .from(payPeriods)
      .where(and(eq(payPeriods.venueId, venueId), lte(payPeriods.fromDay, to), gte(payPeriods.toDay, from)));
  }

  /** The signed-in person's staff memberships at these venue ids. */
  memberships(ids: string[], userId: string) {
    return this.db.select({ id: staffMembers.id }).from(staffMembers).where(and(inArray(staffMembers.venueId, ids), eq(staffMembers.userId, userId)));
  }

  closedPeriods(ids: string[]) {
    return this.db
      .select()
      .from(payPeriods)
      .where(and(inArray(payPeriods.venueId, ids), ne(payPeriods.status, 'DRAFT')))
      .orderBy(desc(payPeriods.fromDay));
  }
}
