import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import { cities, cityLaunchSubscriptions } from '../../database/schema/index.js';

export type LaunchSubRow = typeof cityLaunchSubscriptions.$inferSelect;

@Injectable()
export class LaunchRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getCity(id: string) {
    const [row] = await this.db.select().from(cities).where(eq(cities.id, id));
    return row;
  }

  async findActive(cityId: string, email: string): Promise<LaunchSubRow | undefined> {
    const [row] = await this.db
      .select()
      .from(cityLaunchSubscriptions)
      .where(and(eq(cityLaunchSubscriptions.cityId, cityId), sql`lower(${cityLaunchSubscriptions.email}) = ${email.toLowerCase()}`, isNull(cityLaunchSubscriptions.notifiedAt)));
    return row;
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
