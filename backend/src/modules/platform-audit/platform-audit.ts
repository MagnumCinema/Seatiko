// The platform journal: what admins and the system did to the platform itself (roles, blocks,
// moderation, CRM sync). venue_activities is the per-venue journal; this one is platform-wide.
// Services record in the same transaction as the action. The admin console reads it
// (GET /api/v1/admin/audit, BACKEND_TASKS №79).
import { randomUUID } from 'node:crypto';
import { Global, Injectable, Module } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import { platformAudit, users } from '../../database/schema/index.js';

/** A database or an open transaction. */
export type AuditDb = Pick<Database, 'select' | 'insert'>;

export type AuditEntry = {
  /** Who did it; null / undefined = the system. */
  actorId?: string | null;
  /** Dotted verb: user.role_changed, user.blocked, user.unblocked… */
  action: string;
  target: { type: string; id?: string };
  /** Only the fields that changed, before and after. */
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  note?: string;
};

@Injectable()
export class PlatformAuditService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** Appends one entry; pass the transaction of the action so both commit or neither does. */
  async record(entry: AuditEntry, db: AuditDb = this.db): Promise<void> {
    let actorRole = 'system';
    if (entry.actorId) {
      const [actor] = await db.select({ role: users.role }).from(users).where(eq(users.id, entry.actorId));
      actorRole = actor?.role ?? 'unknown';
    }
    await db.insert(platformAudit).values({
      id: randomUUID(),
      actorUserId: entry.actorId ?? null,
      actorRole,
      action: entry.action,
      targetType: entry.target.type,
      targetId: entry.target.id ?? '',
      before: entry.before ?? null,
      after: entry.after ?? null,
      note: entry.note ?? '',
    });
  }
}

/** Global: any module injects PlatformAuditService. */
@Global()
@Module({ providers: [PlatformAuditService], exports: [PlatformAuditService] })
export class PlatformAuditModule {}
