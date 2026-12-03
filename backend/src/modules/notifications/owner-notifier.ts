import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { eq } from 'drizzle-orm';
import type { Env } from '../../config/env.schema.js';
import type { LocalizedString } from '../../database/schema/columns.js';
import { users } from '../../database/schema/index.js';
import { Mailer } from '../../integrations/messaging/mailer.js';
import { type ModerationEvent, moderationMail } from './moderation-mail.js';
import type { Db } from './notifications.repository.js';
import { NotificationsService } from './notifications.service.js';

export type OwnerEvent = {
  ownerId: string;
  applicationId: string;
  venueId?: string | null;
  name: LocalizedString;
  /** The reason or the moderator's note, shown to the owner. */
  note?: string;
};

/**
 * Tells a venue owner how moderation went (BACKEND_TASKS №76): an in-app notification stored in the
 * caller's transaction and an email through the shared Mailer (outbox in development, SMTP in
 * production). Call it only when the status really changed, so a repeated call sends nothing twice;
 * run the returned function after commit.
 */
@Injectable()
export class OwnerNotifier {
  private readonly logger = new Logger(OwnerNotifier.name);
  private readonly siteUrl: string;

  constructor(
    private readonly notifications: NotificationsService,
    private readonly mailer: Mailer,
    config: ConfigService<Env, true>,
  ) {
    this.siteUrl = (config.get('PUBLIC_SITE_URL', { infer: true }) ?? 'http://localhost').replace(/\/+$/, '');
  }

  async notify(tx: Db, kind: ModerationEvent, e: OwnerEvent): Promise<() => Promise<void>> {
    const note = e.note?.trim() ?? '';
    const publish = await this.notifications.notify(kind, [e.ownerId], { applicationId: e.applicationId, venueId: e.venueId ?? '', note }, tx);
    const [owner] = await tx.select({ email: users.email, locale: users.locale, deletedAt: users.deletedAt }).from(users).where(eq(users.id, e.ownerId));
    return async () => {
      publish();
      if (!owner?.email || owner.deletedAt) return;
      const mail = moderationMail(kind, { locale: owner.locale, name: e.name, note, cabinetUrl: `${this.siteUrl}/cabinet` });
      try {
        // The Mailer records a failed delivery itself; it never throws for a delivery problem.
        await this.mailer.send({ to: owner.email, userId: e.ownerId, kind: `moderation.${kind.toLowerCase()}`, ...mail });
      } catch (error) {
        this.logger.warn(`moderation mail to ${e.ownerId} failed: ${String(error)}`);
      }
    };
  }
}
