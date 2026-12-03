import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import {
  type ActivityChange,
  applicationActivities,
  crmLinks,
  applications,
  cities,
  eventInquiries,
  menuItems,
  openPlaces,
  payPeriods,
  payRules,
  profileChangeRequests,
  supportRequests,
  reservations,
  staffMembers,
  tables,
  users,
  venueRoles,
  workShifts,
} from '../../database/schema/index.js';

/** Restaurant figures the CRM shows on a company (bookings and money come from the period report). */
export type VenueStats = { tables: number; seats: number; menuItems: number };

export type UserRow = typeof users.$inferSelect;
export type ApplicationRow = typeof applications.$inferSelect;

/**
 * What the CRM projection reads (every area, on purpose: it mirrors Seatiko into
 * Twenty) and the few edits Twenty may send back (contacts, descriptive venue
 * fields, booking status — never moderation, publication or ownership).
 */
@Injectable()
export class CrmRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** Links of one kind: Seatiko id → Twenty id and the hash of the last accepted payload. */
  async links(kind: string): Promise<Map<string, { twentyId: string; hash: string }>> {
    const rows = await this.db.select().from(crmLinks).where(eq(crmLinks.kind, kind));
    return new Map(rows.map((r) => [r.seatikoId, { twentyId: r.twentyId, hash: r.hash }]));
  }

  async saveLinks(kind: string, rows: Array<{ seatikoId: string; twentyId: string; hash: string }>): Promise<void> {
    const at = new Date().toISOString();
    for (let i = 0; i < rows.length; i += 500) {
      await this.db
        .insert(crmLinks)
        .values(rows.slice(i, i + 500).map((r) => ({ kind, ...r, syncedAt: at })))
        .onConflictDoUpdate({ target: [crmLinks.kind, crmLinks.seatikoId], set: { twentyId: sql`excluded.twenty_id`, hash: sql`excluded.hash`, syncedAt: sql`excluded.synced_at` } });
    }
  }

  async dropLinks(kind: string, seatikoIds: string[]): Promise<void> {
    if (seatikoIds.length) await this.db.delete(crmLinks).where(and(eq(crmLinks.kind, kind), inArray(crmLinks.seatikoId, seatikoIds)));
  }

  /** A record changed in the CRM: the next sync sends Seatiko's values again. */
  async invalidateLink(twentyId: string): Promise<void> {
    await this.db.update(crmLinks).set({ hash: '' }).where(eq(crmLinks.twentyId, twentyId));
  }

  /** One object forgets its hash: the next sync sends it again (BACKEND_TASKS №84). */
  async invalidateOne(kind: string, seatikoId: string): Promise<void> {
    await this.db.update(crmLinks).set({ hash: '' }).where(and(eq(crmLinks.kind, kind), eq(crmLinks.seatikoId, seatikoId)));
  }

  /** The link of one object, if the CRM has it. */
  async link(kind: string, seatikoId: string): Promise<{ twentyId: string; syncedAt: string } | undefined> {
    const [row] = await this.db
      .select({ twentyId: crmLinks.twentyId, syncedAt: crmLinks.syncedAt })
      .from(crmLinks)
      .where(and(eq(crmLinks.kind, kind), eq(crmLinks.seatikoId, seatikoId)));
    return row;
  }

  /** Every link forgets its hash: the next sync sends everything (a full reconcile). */
  async invalidateAll(): Promise<void> {
    await this.db.update(crmLinks).set({ hash: '' });
  }

  /** Venue id + role key → the venue's own name for the role (custom roles, renamed presets). */
  async roleNames(): Promise<Map<string, string>> {
    const rows = await this.db.select({ venueId: venueRoles.venueId, key: venueRoles.key, name: venueRoles.name }).from(venueRoles);
    return new Map(rows.filter((r) => r.name.trim()).map((r) => [`${r.venueId}\u0000${r.key}`, r.name.trim()]));
  }

  users(): Promise<UserRow[]> {
    return this.db.select().from(users).orderBy(asc(users.createdAt));
  }

  applications(): Promise<ApplicationRow[]> {
    return this.db.select().from(applications).orderBy(asc(applications.createdAt));
  }

  activities() {
    return this.db.select({ applicationId: applicationActivities.applicationId, action: applicationActivities.action, createdAt: applicationActivities.createdAt }).from(applicationActivities);
  }

  /** Staff memberships: who works where, in which role, with which access. */
  staff() {
    return this.db
      .select({ id: staffMembers.id, userId: staffMembers.userId, name: staffMembers.name, venueId: staffMembers.venueId, role: staffMembers.role, status: staffMembers.status, createdAt: staffMembers.createdAt })
      .from(staffMembers);
  }

  shifts() {
    return this.db.select().from(workShifts).orderBy(asc(workShifts.date), asc(workShifts.startTime));
  }

  eventInquiries() {
    return this.db.select().from(eventInquiries).orderBy(asc(eventInquiries.createdAt));
  }

  /** Tables, seats and menu dishes of these venues. */
  async venueStats(venueIds: string[]): Promise<Map<string, VenueStats>> {
    const out = new Map<string, VenueStats>(venueIds.map((id) => [id, { tables: 0, seats: 0, menuItems: 0 }]));
    if (!venueIds.length) return out;
    const [tableRows, menuRows] = await Promise.all([
      this.db
        .select({ venueId: tables.venueId, n: sql<number>`count(*)::int`, seats: sql<number>`coalesce(sum(${tables.seats}), 0)::int` })
        .from(tables)
        .where(inArray(tables.venueId, venueIds))
        .groupBy(tables.venueId),
      this.db.select({ venueId: menuItems.venueId, n: sql<number>`count(*)::int` }).from(menuItems).where(inArray(menuItems.venueId, venueIds)).groupBy(menuItems.venueId),
    ]);
    for (const r of tableRows) Object.assign(out.get(r.venueId)!, { tables: r.n, seats: r.seats });
    for (const r of menuRows) out.get(r.venueId)!.menuItems = r.n;
    return out;
  }

  /** The Seatiko admin with this email (a CRM member acts as them, TWENTY_PLAN T3). */
  async adminByEmail(email: string): Promise<string | undefined> {
    const [row] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(and(sql`lower(${users.email}) = ${email.toLowerCase()}`, eq(users.role, 'admin'), isNull(users.deletedAt)))
      .limit(1);
    return row?.id;
  }

  /** Whether venues use pay (BACKEND_TASKS №78): rules, the last closed period and exports — no amounts or names. */
  async payrollStats(venueIds: string[]): Promise<Map<string, { rules: number; lastClosed: string | null; exports: number }>> {
    const out = new Map<string, { rules: number; lastClosed: string | null; exports: number }>();
    if (!venueIds.length) return out;
    const [rules, periods] = await Promise.all([
      this.db.select({ venueId: payRules.venueId, n: sql<number>`count(*)::int` }).from(payRules).where(inArray(payRules.venueId, venueIds)).groupBy(payRules.venueId),
      this.db
        .select({ venueId: payPeriods.venueId, last: sql<string | null>`max(${payPeriods.toDay}) filter (where ${payPeriods.status} <> 'DRAFT')`, exports: sql<number>`coalesce(sum(${payPeriods.exportCount}), 0)::int` })
        .from(payPeriods)
        .where(inArray(payPeriods.venueId, venueIds))
        .groupBy(payPeriods.venueId),
    ]);
    for (const id of venueIds) out.set(id, { rules: 0, lastClosed: null, exports: 0 });
    for (const r of rules) out.get(r.venueId)!.rules = r.n;
    for (const p of periods) Object.assign(out.get(p.venueId)!, { lastClosed: p.last, exports: p.exports });
    return out;
  }

  /** Open places (OSM / Overture): the sales team's leads (TWENTY_PLAN T5). */
  openPlaces() {
    return this.db.select().from(openPlaces).orderBy(asc(openPlaces.id));
  }

  supportRequests() {
    return this.db.select().from(supportRequests).orderBy(asc(supportRequests.createdAt));
  }

  /** The team's status of a support request, set in the CRM (TWENTY_PLAN T4). */
  async setSupportStatusFromCrm(id: string, status: string, at: string): Promise<'ok' | 'missing'> {
    const [row] = await this.db.select({ status: supportRequests.status }).from(supportRequests).where(eq(supportRequests.id, id));
    if (!row) return 'missing';
    if (row.status === status) return 'ok';
    await this.db.update(supportRequests).set({ status, updatedAt: at, resolvedAt: status === 'RESOLVED' ? at : null }).where(eq(supportRequests.id, id));
    return 'ok';
  }

  changeRequests() {
    return this.db.select().from(profileChangeRequests).orderBy(asc(profileChangeRequests.createdAt));
  }

  /** What approved change requests changed, from the profile journal (BACKEND_TASKS №34). */
  async approvedChanges(): Promise<Map<string, ActivityChange[]>> {
    const rows = await this.db
      .select({ changeRequestId: applicationActivities.changeRequestId, changes: applicationActivities.changes })
      .from(applicationActivities)
      .where(and(eq(applicationActivities.action, 'PROFILE_CHANGE_APPROVED'), ne(applicationActivities.changeRequestId, '')));
    return new Map(rows.map((r) => [r.changeRequestId, r.changes]));
  }

  /** Banquet request status set in the CRM (the site has no control for it). */
  async setInquiryStatusFromCrm(id: string, status: string, at: string): Promise<'ok' | 'missing'> {
    const [row] = await this.db.update(eventInquiries).set({ status, updatedAt: at }).where(eq(eventInquiries.id, id)).returning({ id: eventInquiries.id });
    return row ? 'ok' : 'missing';
  }

  cities() {
    return this.db.select({ id: cities.id, name: cities.name }).from(cities);
  }

  reservations() {
    return this.db
      .select({ r: reservations, tableNumber: tables.number })
      .from(reservations)
      .leftJoin(tables, eq(tables.id, reservations.tableId))
      .orderBy(asc(reservations.createdAt));
  }

  /** Contact fields from the CRM; a deleted account never gets its data back. */
  async updateUserFromCrm(id: string, p: { firstName: string; lastName: string; email: string; phone: string; locale: string }, at: string): Promise<'ok' | 'missing' | 'email_taken'> {
    const [u] = await this.db.select().from(users).where(eq(users.id, id));
    if (!u || u.deletedAt) return 'missing';
    if (p.email) {
      const [taken] = await this.db.select({ id: users.id }).from(users).where(and(sql`lower(${users.email}) = lower(${p.email})`, ne(users.id, id)));
      if (taken) return 'email_taken';
    }
    const firstName = p.firstName || u.firstName;
    const lastName = p.lastName || u.lastName;
    await this.db
      .update(users)
      .set({
        ...(p.email ? { email: p.email } : {}),
        firstName,
        lastName,
        ...(p.phone ? { phone: p.phone } : {}),
        ...(['ru', 'en', 'ro'].includes(p.locale) ? { locale: p.locale } : {}),
        ...(`${firstName} ${lastName}`.trim() ? { displayName: `${firstName} ${lastName}`.trim() } : {}),
        updatedAt: at,
      })
      .where(eq(users.id, id));
    return 'ok';
  }

  async application(id: string): Promise<ApplicationRow | undefined> {
    const [row] = await this.db.select().from(applications).where(eq(applications.id, id));
    return row;
  }

  /** Descriptive fields edited in the CRM, journaled as CRM_PROFILE_UPDATED. */
  async updateApplicationFromCrm(id: string, patch: Partial<typeof applications.$inferInsert>, changed: string[], changes: ActivityChange[], at: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.update(applications).set({ ...patch, updatedAt: at }).where(eq(applications.id, id));
      await tx.insert(applicationActivities).values({ id: randomUUID(), applicationId: id, actorUserId: 'twenty-crm', actorRole: 'system', action: 'CRM_PROFILE_UPDATED', changedFields: changed, changes, createdAt: at });
    });
  }
}
