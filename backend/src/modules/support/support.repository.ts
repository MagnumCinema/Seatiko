import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, isNull, or } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import { applications, reservations, supportRequests, users, venues } from '../../database/schema/index.js';

export type SupportRow = typeof supportRequests.$inferSelect;

@Injectable()
export class SupportRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async insert(row: typeof supportRequests.$inferInsert): Promise<SupportRow> {
    const [created] = await this.db.insert(supportRequests).values(row).returning();
    return created;
  }

  mine(userId: string) {
    return this.db.select().from(supportRequests).where(eq(supportRequests.userId, userId)).orderBy(desc(supportRequests.createdAt)).limit(50);
  }

  all() {
    return this.db.select().from(supportRequests).orderBy(desc(supportRequests.createdAt));
  }

  async account(userId: string) {
    const [row] = await this.db.select({ email: users.email, name: users.displayName }).from(users).where(and(eq(users.id, userId), isNull(users.deletedAt)));
    return row;
  }

  /** A venue or an application with this id. */
  async venueExists(id: string): Promise<boolean> {
    const [venue] = await this.db.select({ id: venues.id }).from(venues).where(eq(venues.id, id)).limit(1);
    if (venue) return true;
    const [app] = await this.db.select({ id: applications.id }).from(applications).where(or(eq(applications.id, id), eq(applications.venueId, id))).limit(1);
    return Boolean(app);
  }

  async reservationOf(id: string) {
    const [row] = await this.db.select({ userId: reservations.userId, venueId: reservations.venueId }).from(reservations).where(eq(reservations.id, id));
    return row;
  }

  /** The team's status from the CRM; RESOLVED stamps the time. */
  async setStatus(id: string, status: string, at: string): Promise<'ok' | 'missing'> {
    const [row] = await this.db.select({ status: supportRequests.status }).from(supportRequests).where(eq(supportRequests.id, id));
    if (!row) return 'missing';
    if (row.status === status) return 'ok';
    await this.db
      .update(supportRequests)
      .set({ status, updatedAt: at, resolvedAt: status === 'RESOLVED' ? at : null })
      .where(eq(supportRequests.id, id));
    return 'ok';
  }
}
