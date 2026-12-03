import { Injectable, Logger } from '@nestjs/common';
import { Clock } from '../../core/time/time.js';
import { Mailer, type MailReceipt, type OutgoingMail } from './mailer.js';
import { OutboxRepository } from './outbox.repository.js';

/**
 * Development mailer (MAIL_TRANSPORT=outbox, the default): nothing is delivered. The
 * message is stored in outbound_messages (status LOGGED) and its text is logged, so a
 * developer opens the link from the console or from GET /api/v1/admin/outbox.
 */
@Injectable()
export class OutboxMailer extends Mailer {
  readonly transport = 'outbox';
  private readonly logger = new Logger('Mail');

  constructor(
    private readonly outbox: OutboxRepository,
    private readonly clock: Clock,
    /** Production keeps no one-time links in the table. */
    private readonly redactSensitive: boolean,
  ) {
    super();
  }

  async send(mail: OutgoingMail): Promise<MailReceipt> {
    const body = mail.sensitive && this.redactSensitive ? '' : mail.text;
    const id = await this.outbox.insert({
      channel: 'email',
      kind: mail.kind,
      recipient: mail.to.trim().toLowerCase(),
      userId: mail.userId ?? null,
      subject: mail.subject,
      body,
      transport: this.transport,
      status: 'LOGGED',
      createdAt: this.clock.now().toISOString(),
    });
    this.logger.log(`[outbox] ${mail.kind} → ${mail.to}: ${mail.subject}${this.redactSensitive ? '' : `\n${mail.text}`}`);
    return { id, status: 'LOGGED', transport: this.transport };
  }
}
