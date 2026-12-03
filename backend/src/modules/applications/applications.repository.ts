import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { type SQL, and, desc, eq, getTableColumns, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import {
  applicationActivities,
  applicationNotes,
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
export type NoteRow = typeof applicationNotes.$inferSelect;

/** Admin list filters (BACKEND_TASKS №75, №77): `assignee` is a user id or `none`. */
export type AdminListFilter = { q: string; statuses: string[]; assignee?: string; limit?: number; offset: number };

const escapeLike = (q: string) => q.replace(/[\\%_]/g, (c) => `\\${c}`);
const anyLocale = (col: typeof applications.name, pattern: string) =>
  sql`(${col}->>'ru' ilike ${pattern} or ${col}->>'en' ilike ${pattern} or ${col}->>'ro' ilike ${pattern})`;
const ownerName = sql`coalesce(nullif(trim(${users.displayName}), ''), trim(${users.firstName} || ' ' || ${users.lastName}))`;
const assigneeIs = (col: typeof applications.assigneeUserId | typeof profileChangeRequests.assigneeUserId, assignee?: string): SQL | undefined =>
  assignee === undefined ? undefined : assignee === 'none' ? isNull(col) : eq(col, assignee);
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

  /** The moderation list: search, statuses, assignee and a page (BACKEND_TASKS №75, №77). */
  async adminList(f: AdminListFilter): Promise<{ rows: ApplicationRow[]; total: number }> {
    const p = `%${escapeLike(f.q)}%`;
    const where = and(
      f.statuses.length ? inArray(applications.status, f.statuses) : undefined,
      assigneeIs(applications.assigneeUserId, f.assignee),
      f.q
        ? or(
            anyLocale(applications.name, p),
            ilike(applications.phone, p),
            ilike(applications.email, p),
            ilike(users.email, p),
            sql`${ownerName} ilike ${p}`,
            eq(applications.id, f.q),
            eq(applications.venueId, f.q),
          )
        : undefined,
    );
    const page = this.db
      .select(getTableColumns(applications))
      .from(applications)
      .leftJoin(users, eq(users.id, applications.ownerUserId))
      .where(where)
      .orderBy(desc(applications.updatedAt), desc(applications.id))
      .offset(f.offset);
    const [rows, [total]] = await Promise.all([
      f.limit === undefined ? page : page.limit(f.limit),
      this.db.select({ n: sql<number>`count(*)::int` }).from(applications).leftJoin(users, eq(users.id, applications.ownerUserId)).where(where),
    ]);
    return { rows, total: total?.n ?? 0 };
  }

  /** Change requests for the moderation list: search (venue name, owner), statuses, assignee and a page. */
  async adminChanges(f: AdminListFilter): Promise<{ rows: ChangeRow[]; total: number }> {
    const p = `%${escapeLike(f.q)}%`;
    const where = and(
      f.statuses.length ? inArray(profileChangeRequests.status, f.statuses) : undefined,
      assigneeIs(profileChangeRequests.assigneeUserId, f.assignee),
      f.q
        ? or(anyLocale(applications.name, p), ilike(users.email, p), sql`${ownerName} ilike ${p}`, eq(profileChangeRequests.id, f.q), eq(applications.id, f.q))
        : undefined,
    );
    const from = () =>
      this.db
        .select(getTableColumns(profileChangeRequests))
        .from(profileChangeRequests)
        .innerJoin(applications, eq(applications.id, profileChangeRequests.applicationId))
        .leftJoin(users, eq(users.id, profileChangeRequests.ownerUserId));
    const page = from().where(where).orderBy(desc(profileChangeRequests.createdAt), desc(profileChangeRequests.id)).offset(f.offset);
    const [rows, [total]] = await Promise.all([
      f.limit === undefined ? page : page.limit(f.limit),
      this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(profileChangeRequests)
        .innerJoin(applications, eq(applications.id, profileChangeRequests.applicationId))
        .leftJoin(users, eq(users.id, profileChangeRequests.ownerUserId))
        .where(where),
    ]);
    return { rows, total: total?.n ?? 0 };
  }

  async notes(appId: string): Promise<Array<NoteRow & { authorName: string }>> {
    return this.db
      .select({ ...getTableColumns(applicationNotes), authorName: sql<string>`coalesce(${ownerName}, ${users.email}, '')` })
      .from(applicationNotes)
      .leftJoin(users, eq(users.id, applicationNotes.authorUserId))
      .where(eq(applicationNotes.applicationId, appId))
      .orderBy(desc(applicationNotes.createdAt), desc(applicationNotes.id));
  }

  async note(id: string, db: Db = this.db): Promise<NoteRow | undefined> {
    const [row] = await db.select().from(applicationNotes).where(eq(applicationNotes.id, id));
    return row;
  }

  async insertNote(db: Db, row: typeof applicationNotes.$inferInsert): Promise<NoteRow> {
    const [created] = await db.insert(applicationNotes).values(row).returning();
    return created;
  }

  async updateNote(db: Db, id: string, patch: Partial<typeof applicationNotes.$inferInsert>): Promise<NoteRow> {
    const [row] = await db.update(applicationNotes).set(patch).where(eq(applicationNotes.id, id)).returning();
    return row;
  }

  async deleteNote(db: Db, id: string): Promise<void> {
    await db.delete(applicationNotes).where(eq(applicationNotes.id, id));
  }

  /** Notes per application (for the list badge). */
  async noteCounts(appIds: string[]): Promise<Map<string, number>> {
    if (!appIds.length) return new Map();
    const rows = await this.db
      .select({ id: applicationNotes.applicationId, n: sql<number>`count(*)::int` })
      .from(applicationNotes)
      .where(inArray(applicationNotes.applicationId, appIds))
      .groupBy(applicationNotes.applicationId);
    return new Map(rows.map((r) => [r.id, r.n]));
  }

  /** Suspension of the published venues (BACKEND_TASKS №78), by venue id. */
  async venueStates(venueIds: string[], db: Db = this.db): Promise<Map<string, { suspendedAt: string | null; suspendReason: string }>> {
    if (!venueIds.length) return new Map();
    const rows = await db.select({ id: venues.id, suspendedAt: venues.suspendedAt, suspendReason: venues.suspendReason }).from(venues).where(inArray(venues.id, venueIds));
    return new Map(rows.map((r) => [r.id, { suspendedAt: r.suspendedAt, suspendReason: r.suspendReason }]));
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

  /** Image URLs of the dishes of these venues (removed with the venue). */
  /** The dish photo files of these venues: square and wide URLs and the stored keys (BACKEND_TASKS №26). */
  async menuImages(db: Db, venueIds: string[]): Promise<{ urls: string[]; keys: string[] }> {
    if (!venueIds.length) return { urls: [], keys: [] };
    const rows = await db
      .select({ url: menuItems.imageUrl, wide: menuItems.imageWideUrl, keys: menuItems.imageKeys })
      .from(menuItems)
      .where(inArray(menuItems.venueId, venueIds));
    return { urls: rows.flatMap((r) => [r.url, r.wide]).filter(Boolean), keys: rows.flatMap((r) => r.keys).filter(Boolean) };
  }

  /**
   * What storage under venues/ and menu/ may keep (BACKEND_TASKS №51): ids of applications and venues
   * (the folder owners), and every file still referenced — application photos and cover, venue photos
   * and image, pending change-request uploads, dish photos (square, wide and their stored keys) — as
   * URLs or as storage keys.
   */
  async mediaInUse(): Promise<{ ids: Set<string>; urls: Set<string>; keys: Set<string> }> {
    const [apps, venueRows, changes, dishes] = await Promise.all([
      this.db
        .select({ id: applications.id, venueId: applications.venueId, photos: applications.photoUrls, cover: applications.coverUrl })
        .from(applications),
      this.db.select({ id: venues.id, photos: venues.photoUrls, image: venues.imageUrl }).from(venues),
      this.db.select({ patch: profileChangeRequests.patch }).from(profileChangeRequests).where(eq(profileChangeRequests.status, 'PENDING')),
      this.db.select({ url: menuItems.imageUrl, wide: menuItems.imageWideUrl, keys: menuItems.imageKeys }).from(menuItems),
    ]);
    const ids = new Set<string>([...apps.flatMap((a) => [a.id, ...(a.venueId ? [a.venueId] : [])]), ...venueRows.map((v) => v.id)]);
    const urls = new Set<string>([
      ...apps.flatMap((a) => [...a.photos, a.cover]),
      ...venueRows.flatMap((v) => [...v.photos, v.image]),
      ...changes.flatMap((c) => c.patch.add_photos ?? []),
      ...dishes.flatMap((d) => [d.url, d.wide]),
    ]);
    urls.delete('');
    const keys = new Set<string>(dishes.flatMap((d) => d.keys));
    keys.delete('');
    return { ids, urls, keys };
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

  async changeById(id: string): Promise<ChangeRow | undefined> {
    const [row] = await this.db.select().from(profileChangeRequests).where(eq(profileChangeRequests.id, id));
    return row;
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
