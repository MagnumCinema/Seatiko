import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import { outboundMessages } from '../../database/schema/index.js';

export type OutboundMessage = typeof outboundMessages.$inferSelect;
export type OutboundInsert = Omit<typeof outboundMessages.$inferInsert, 'id'>;
export type OutboxQuery = { channel?: string; recipient?: string; kind?: string; after?: { at: string; id: string }; limit: number };

/** outbound_messages: written by every sender (email now, SMS and push later), read by admins. */
@Injectable()
export class OutboxRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async insert(row: OutboundInsert): Promise<string> {
    const id = randomUUID();
    await this.db.insert(outboundMessages).values({ ...row, id });
    return id;
  }

  async finish(id: string, patch: { status: string; error?: string; sentAt?: string }): Promise<void> {
    await this.db.update(outboundMessages).set(patch).where(eq(outboundMessages.id, id));
  }

  /** Newest first; `after` is the last row of the previous page. */
  list(q: OutboxQuery): Promise<OutboundMessage[]> {
    const where: SQL[] = [];
    if (q.channel) where.push(eq(outboundMessages.channel, q.channel));
    if (q.recipient) where.push(eq(outboundMessages.recipient, q.recipient.trim().toLowerCase()));
    if (q.kind) where.push(eq(outboundMessages.kind, q.kind));
    if (q.after) where.push(sql`(${outboundMessages.createdAt}, ${outboundMessages.id}) < (${q.after.at}::timestamptz, ${q.after.id})`);
    return this.db
      .select()
      .from(outboundMessages)
      .where(where.length ? and(...where) : undefined)
      .orderBy(desc(outboundMessages.createdAt), desc(outboundMessages.id))
      .limit(q.limit);
  }
}
