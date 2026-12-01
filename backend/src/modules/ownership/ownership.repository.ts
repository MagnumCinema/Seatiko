import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import { type ActivityChange, applicationActivities, applications, ownershipTransfers, staffMembers, users } from '../../database/schema/index.js';

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
export type Db = Database | Tx;
export type TransferRow = typeof ownershipTransfers.$inferSelect;
export type ApplicationRow = typeof applications.$inferSelect;
export type UserRow = typeof users.$inferSelect;

/** A person as the transfer screens show them. */
export type Person = { id: string; name: string; email: string };

const nameSql = sql<string>`coalesce(nullif(trim(${users.displayName}), ''), nullif(trim(${users.firstName} || ' ' || ${users.lastName}), ''), ${users.email})`;

@Injectable()
export class OwnershipRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  async application(id: string, db: Db = this.db): Promise<ApplicationRow | undefined> {
    const [row] = await db.select().from(applications).where(eq(applications.id, id));
    return row;
  }

  async lockApplication(tx: Tx, id: string): Promise<ApplicationRow | undefined> {
    const [row] = await tx.select().from(applications).where(eq(applications.id, id)).for('update');
    return row;
  }

  async user(id: string, db: Db = this.db): Promise<UserRow | undefined> {
    const [row] = await db.select().from(users).where(eq(users.id, id));
    return row;
  }

  async userByEmail(email: string): Promise<UserRow | undefined> {
    const [row] = await this.db.select().from(users).where(sql`lower(${users.email}) = ${email.toLowerCase()}`);
    return row;
  }

  async people(ids: string[]): Promise<Map<string, Person>> {
    if (!ids.length) return new Map();
    const rows = await this.db.select({ id: users.id, name: nameSql, email: users.email }).from(users).where(inArray(users.id, [...new Set(ids)]));
    return new Map(rows.map((r) => [r.id, r]));
  }

  async applicationsByIds(ids: string[]): Promise<ApplicationRow[]> {
    return ids.length ? this.db.select().from(applications).where(inArray(applications.id, [...new Set(ids)])) : [];
  }

  async pendingOf(applicationId: string): Promise<TransferRow | undefined> {
    const [row] = await this.db.select().from(ownershipTransfers).where(and(eq(ownershipTransfers.applicationId, applicationId), eq(ownershipTransfers.status, 'PENDING')));
    return row;
  }

  async insert(row: typeof ownershipTransfers.$inferInsert, db: Db = this.db): Promise<TransferRow> {
    const [created] = await db.insert(ownershipTransfers).values(row).returning();
    return created;
  }

  ofApplication(applicationId: string): Promise<TransferRow[]> {
    return this.db.select().from(ownershipTransfers).where(eq(ownershipTransfers.applicationId, applicationId)).orderBy(desc(ownershipTransfers.createdAt));
  }

  incoming(userId: string): Promise<TransferRow[]> {
    return this.db
      .select()
      .from(ownershipTransfers)
      .where(and(eq(ownershipTransfers.toUserId, userId), eq(ownershipTransfers.status, 'PENDING')))
      .orderBy(desc(ownershipTransfers.createdAt));
  }

  async lock(tx: Tx, id: string): Promise<TransferRow | undefined> {
    const [row] = await tx.select().from(ownershipTransfers).where(eq(ownershipTransfers.id, id)).for('update');
    return row;
  }

  async decide(tx: Tx, id: string, status: string, at: string): Promise<TransferRow> {
    const [row] = await tx.update(ownershipTransfers).set({ status, decidedAt: at }).where(eq(ownershipTransfers.id, id)).returning();
    return row;
  }

  async setOwner(tx: Tx, applicationId: string, ownerId: string, at: string): Promise<void> {
    await tx.update(applications).set({ ownerUserId: ownerId, updatedAt: at }).where(eq(applications.id, applicationId));
  }

  async setRole(tx: Tx, userId: string, role: string, at: string): Promise<void> {
    await tx.update(users).set({ role, updatedAt: at }).where(eq(users.id, userId));
  }

  /** Other applications the user still owns. */
  async ownsOther(tx: Tx, userId: string, exceptApplicationId: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: applications.id })
      .from(applications)
      .where(and(eq(applications.ownerUserId, userId), ne(applications.id, exceptApplicationId)))
      .limit(1);
    return Boolean(row);
  }

  /** Active memberships of the user elsewhere (they stay staff). */
  async staffElsewhere(tx: Tx, userId: string, exceptVenueIds: string[]): Promise<boolean> {
    const rows = await tx.select({ venueId: staffMembers.venueId }).from(staffMembers).where(and(eq(staffMembers.userId, userId), eq(staffMembers.status, 'ACTIVE')));
    return rows.some((r) => !exceptVenueIds.includes(r.venueId));
  }

  async removeMembership(tx: Tx, venueIds: string[], userId: string): Promise<void> {
    await tx.delete(staffMembers).where(and(inArray(staffMembers.venueId, venueIds), eq(staffMembers.userId, userId)));
  }

  /** The previous owner joins the team with the role they keep. */
  async addMember(tx: Tx, venueId: string, user: UserRow, role: string, at: string): Promise<void> {
    const name = user.displayName.trim() || `${user.firstName} ${user.lastName}`.trim();
    await tx.insert(staffMembers).values({ id: randomUUID(), venueId, userId: user.id, name, email: user.email.toLowerCase(), role, status: 'ACTIVE', onShift: false, createdAt: at });
  }

  async journal(db: Db, row: { applicationId: string; actorId: string; actorRole: string; action: string; changes?: ActivityChange[]; note?: string; at: string }): Promise<void> {
    await db.insert(applicationActivities).values({
      id: randomUUID(),
      applicationId: row.applicationId,
      actorUserId: row.actorId,
      actorRole: row.actorRole,
      action: row.action,
      changedFields: row.changes?.length ? ['owner'] : [],
      changes: row.changes ?? [],
      note: row.note ?? '',
      createdAt: row.at,
    });
  }
}
