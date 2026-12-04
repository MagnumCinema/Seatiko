import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import { cities, cityLaunchSubscriptions, users } from '../../database/schema/index.js';

export type LaunchSubRow = typeof cityLaunchSubscriptions.$inferSelect;

@Injectable()
export class LaunchRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getCity(id: string) {
    const [row] = await this.db.select().from(cities).where(eq(cities.id, id));
    return row;
  }

  async setAvailable(cityId: string, available: boolean): Promise<boolean> {
    const res = await this.db.update(cities).set({ available }).where(and(eq(cities.id, cityId), eq(cities.available, !available))).returning({ id: cities.id });
    return res.length > 0;
  }

  async findActive(cityId: string, email: string): Promise<LaunchSubRow | undefined> {
    const [row] = await this.db
      .select()
      .from(cityLaunchSubscriptions)
      .where(and(eq(cityLaunchSubscriptions.cityId, cityId), sql`lower(${cityLaunchSubscriptions.email}) = ${email.toLowerCase()}`, isNull(cityLaunchSubscriptions.notifiedAt)));
    return row;
  }

  /** Subscribers who have not yet received the launch mail. */
  async listPending(cityId: string): Promise<LaunchSubRow[]> {
    return this.db
      .select()
      .from(cityLaunchSubscriptions)
      .where(and(eq(cityLaunchSubscriptions.cityId, cityId), isNull(cityLaunchSubscriptions.notifiedAt)));
  }

  async markNotified(id: string, at: string): Promise<void> {
    await this.db.update(cityLaunchSubscriptions).set({ notifiedAt: at }).where(and(eq(cityLaunchSubscriptions.id, id), isNull(cityLaunchSubscriptions.notifiedAt)));
  }

  /** Locales of linked accounts (missing ids are skipped). */
  async localesByUserIds(ids: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return new Map();
    const rows = await this.db.select({ id: users.id, locale: users.locale }).from(users).where(inArray(users.id, unique));
    return new Map(rows.map((r) => [r.id, r.locale]));
  }

  async insert(row: typeof cityLaunchSubscriptions.$inferInsert): Promise<LaunchSubRow> {
    const [created] = await this.db.insert(cityLaunchSubscriptions).values(row).returning();
    return created;
  }

  async byUnsubToken(token: string): Promise<LaunchSubRow | undefined> {
    const [row] = await this.db.select().from(cityLaunchSubscriptions).where(eq(cityLaunchSubscriptions.unsubToken, token));
    return row;
  }

  async deleteByToken(token: string): Promise<boolean> {
    const res = await this.db.delete(cityLaunchSubscriptions).where(eq(cityLaunchSubscriptions.unsubToken, token)).returning({ id: cityLaunchSubscriptions.id });
    return res.length > 0;
  }
}
