import { Injectable, Logger } from '@nestjs/common';
import { Mailer as NestMailer } from '@nestjs/mail';
import { Clock } from '../../core/time/time.js';
import { Mailer, type MailReceipt, type OutgoingMail } from './mailer.js';
import { OutboxRepository } from './outbox.repository.js';

/**
 * Real delivery over SMTP (MAIL_TRANSPORT=smtp, SMTP_URL, MAIL_FROM) through @nestjs/mail.
 * The row is written first (so a crash mid-send still leaves a trace), then marked SENT or
 * FAILED. One-time links are never kept in the table.
 */
@Injectable()
export class SmtpMailer extends Mailer {
  readonly transport = 'smtp';
  private readonly logger = new Logger('Mail');

  constructor(
    private readonly outbox: OutboxRepository,
    private readonly clock: Clock,
    private readonly mailer: NestMailer,
  ) {
    super();
  }

  async send(mail: OutgoingMail): Promise<MailReceipt> {
    const id = await this.outbox.insert({
      channel: 'email',
      kind: mail.kind,
      recipient: mail.to.trim().toLowerCase(),
      userId: mail.userId ?? null,
      subject: mail.subject,
      body: mail.sensitive ? '' : mail.text,
      transport: this.transport,
      status: 'FAILED',
      error: 'sending',
      createdAt: this.clock.now().toISOString(),
    });
    // .invalid never resolves (RFC 2606): erased accounts and accounts whose provider shared no email.
    if (/\.invalid$/i.test(mail.to.trim())) {
      await this.outbox.finish(id, { status: 'FAILED', error: 'undeliverable_address' });
      return { id, status: 'FAILED', transport: this.transport };
    }
    try {
      // The outbox id makes a redelivery carry the same Message-ID (servers drop the duplicate).
      await this.mailer.send({ to: mail.to, subject: mail.subject, text: mail.text, ...(mail.html ? { html: mail.html } : {}), idempotencyKey: id });
      await this.outbox.finish(id, { status: 'SENT', error: '', sentAt: this.clock.now().toISOString() });
      return { id, status: 'SENT', transport: this.transport };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`${mail.kind} → ${mail.to} failed: ${message}`);
      await this.outbox.finish(id, { status: 'FAILED', error: message.slice(0, 500) });
      return { id, status: 'FAILED', transport: this.transport };
    }
  }
}
