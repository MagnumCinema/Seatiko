import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, getTableColumns, inArray, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import {
  applicationActivities,
  applications,
  menuItems,
  profileChangeRequests,
  staffMembers,
  tables,
  users,
  venueRoles,
  venues,
  waiterCalls,
  workShifts,
} from '../../database/schema/index.js';

export type ApplicationRow = typeof applications.$inferSelect;
export type ActivityRow = typeof applicationActivities.$inferSelect;
export type ChangeRow = typeof profileChangeRequests.$inferSelect;
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
export type Db = Database | Tx;

/** Restaurant applications, their journal and profile changes; publishing creates the venue. */
@Injectable()
export class ApplicationsRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  async byId(id: string, db: Db = this.db): Promise<ApplicationRow | undefined> {
    const [row] = await db.select().from(applications).where(eq(applications.id, id));
    return row;
  }

  async lock(tx: Tx, id: string): Promise<ApplicationRow | undefined> {
    const [row] = await tx.select().from(applications).where(eq(applications.id, id)).for('update');
    return row;
  }

  byOwner(ownerId: string): Promise<ApplicationRow[]> {
    return this.db.select().from(applications).where(eq(applications.ownerUserId, ownerId)).orderBy(desc(applications.updatedAt));
  }

  byIds(ids: string[]): Promise<ApplicationRow[]> {
    return ids.length ? this.db.select().from(applications).where(inArray(applications.id, ids)) : Promise.resolve([]);
  }

  /** Photos other PENDING requests of the application still want to add (they must stay in storage). */
  async pendingPhotoUploads(db: Db, appId: string, exceptRequestId: string): Promise<string[]> {
    const rows = await db
      .select({ id: profileChangeRequests.id, patch: profileChangeRequests.patch })
      .from(profileChangeRequests)
      .where(and(eq(profileChangeRequests.applicationId, appId), eq(profileChangeRequests.status, 'PENDING')));
    return rows.filter((r) => r.id !== exceptRequestId).flatMap((r) => r.patch.add_photos ?? []);
  }

  all(status?: string): Promise<ApplicationRow[]> {
    return this.db.select().from(applications).where(status ? eq(applications.status, status) : undefined).orderBy(desc(applications.updatedAt));
  }

  async insert(db: Db, row: typeof applications.$inferInsert): Promise<ApplicationRow> {
    const [created] = await db.insert(applications).values(row).returning();
    return created;
  }

  async update(db: Db, id: string, patch: Partial<typeof applications.$inferInsert>): Promise<ApplicationRow> {
    const [row] = await db.update(applications).set(patch).where(eq(applications.id, id)).returning();
    return row;
  }

  async userRole(id: string, db: Db = this.db): Promise<string | undefined> {
    const [row] = await db.select({ role: users.role }).from(users).where(eq(users.id, id));
    return row?.role;
  }

  async record(db: Db, row: typeof applicationActivities.$inferInsert): Promise<void> {
    await db.insert(applicationActivities).values(row);
  }

  /** The application journal, newest first, with each author's name as it is now (the CRM and the system have none). */
  activity(appId: string): Promise<Array<ActivityRow & { actorName: string }>> {
    return this.db
      .select({ ...getTableColumns(applicationActivities), actorName: sql<string>`coalesce(nullif(trim(${users.displayName}), ''), nullif(trim(${users.firstName} || ' ' || ${users.lastName}), ''), ${users.email}, '')` })
      .from(applicationActivities)
      .leftJoin(users, eq(users.id, applicationActivities.actorUserId))
      .where(eq(applicationActivities.applicationId, appId))
      .orderBy(desc(applicationActivities.createdAt));
  }

  /** Deletes the application and its published venue with everything at it. */
  async remove(tx: Tx, app: ApplicationRow): Promise<void> {
    const venueIds = [app.id, ...(app.venueId ? [app.venueId] : [])];
    await tx.delete(staffMembers).where(inArray(staffMembers.venueId, venueIds));
    await tx.delete(workShifts).where(inArray(workShifts.venueId, venueIds));
    await tx.delete(venueRoles).where(inArray(venueRoles.venueId, venueIds));
    await tx.delete(waiterCalls).where(inArray(waiterCalls.venueId, venueIds));
    if (app.venueId) await tx.delete(venues).where(eq(venues.id, app.venueId)); // tables, menu, bookings, waitlist cascade
    await tx.delete(applications).where(eq(applications.id, app.id));
  }

  async insertChange(db: Db, row: typeof profileChangeRequests.$inferInsert): Promise<ChangeRow> {
    const [created] = await db.insert(profileChangeRequests).values(row).returning();
    return created;
  }

  /** Change requests of the applications the user owns now (after a hand-over, the previous owner's too); all for admins. */
  changes(ownerId?: string): Promise<ChangeRow[]> {
    return this.db
      .select(getTableColumns(profileChangeRequests))
      .from(profileChangeRequests)
      .innerJoin(applications, eq(applications.id, profileChangeRequests.applicationId))
      .where(ownerId ? eq(applications.ownerUserId, ownerId) : undefined)
      .orderBy(desc(profileChangeRequests.createdAt));
  }

  /**
   * Field diffs stored on PROFILE_CHANGE_* journal rows for the given change requests
   * (decided requests no longer recompute against the live profile). Prefers the
   * request-time snapshot, then approval, then rejection.
   */
  async changeRequestDiffs(ids: string[]): Promise<Map<string, ActivityRow['changes']>> {
    const out = new Map<string, ActivityRow['changes']>();
    if (!ids.length) return out;
    const rank = (action: string) =>
      action === 'PROFILE_CHANGE_REQUESTED' ? 0 : action === 'PROFILE_CHANGE_APPROVED' ? 1 : 2;
    const best = new Map<string, number>();
    const rows = await this.db
      .select({
        changeRequestId: applicationActivities.changeRequestId,
        changes: applicationActivities.changes,
        action: applicationActivities.action,
      })
      .from(applicationActivities)
      .where(
        and(
          inArray(applicationActivities.changeRequestId, ids),
          inArray(applicationActivities.action, [
            'PROFILE_CHANGE_REQUESTED',
            'PROFILE_CHANGE_APPROVED',
            'PROFILE_CHANGE_REJECTED',
          ]),
        ),
      );
    for (const row of rows) {
      if (!row.changeRequestId || !row.changes?.length) continue;
      const score = rank(row.action);
      const prev = best.get(row.changeRequestId);
      if (prev === undefined || score < prev) {
        best.set(row.changeRequestId, score);
        out.set(row.changeRequestId, row.changes);
      }
    }
    return out;
  }

  /** Display names for user ids (owner / moderator labels on change requests). */
  async userNames(ids: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return out;
    const rows = await this.db
      .select({
        id: users.id,
        name: sql<string>`coalesce(nullif(trim(${users.displayName}), ''), nullif(trim(${users.firstName} || ' ' || ${users.lastName}), ''), ${users.email}, '')`,
      })
      .from(users)
      .where(inArray(users.id, unique));
    for (const row of rows) out.set(row.id, row.name);
    return out;
  }

  async lockChange(tx: Tx, id: string): Promise<ChangeRow | undefined> {
    const [row] = await tx.select().from(profileChangeRequests).where(eq(profileChangeRequests.id, id)).for('update');
    return row;
  }

  async updateChange(tx: Tx, id: string, patch: Partial<typeof profileChangeRequests.$inferInsert>): Promise<ChangeRow> {
    const [row] = await tx.update(profileChangeRequests).set(patch).where(eq(profileChangeRequests.id, id)).returning();
    return row;
  }

  async insertVenue(tx: Tx, row: typeof venues.$inferInsert): Promise<void> {
    await tx.insert(venues).values(row);
  }

  async updateVenue(tx: Tx, id: string, patch: Partial<typeof venues.$inferInsert>): Promise<void> {
    await tx.update(venues).set(patch).where(eq(venues.id, id));
  }

  async insertTables(tx: Tx, rows: Array<typeof tables.$inferInsert>): Promise<void> {
    if (rows.length) await tx.insert(tables).values(rows);
  }

  /** Records made under the application id during onboarding move to the new venue. */
  async moveToVenue(tx: Tx, appId: string, venueId: string): Promise<void> {
    await tx.update(menuItems).set({ venueId }).where(eq(menuItems.venueId, appId));
    await tx.update(staffMembers).set({ venueId }).where(eq(staffMembers.venueId, appId));
    await tx.update(workShifts).set({ venueId }).where(eq(workShifts.venueId, appId));
    await tx.update(venueRoles).set({ venueId }).where(eq(venueRoles.venueId, appId));
  }
}
