import { Injectable, Logger } from '@nestjs/common';
import { Clock } from '../../core/time/time.js';
import type { MailStatus } from './mailer.js';
import { OutboxRepository } from './outbox.repository.js';

/** One SMS to a person (waitlist "your table is ready", BACKEND_TASKS №56). */
export type OutgoingSms = {
  /** E.164 phone (+37369123456). */
  to: string;
  text: string;
  /** What the message is, for the outbox: waitlist_ready… */
  kind: string;
  userId?: string;
};

export type SmsReceipt = { id: string; status: MailStatus; transport: string };

/**
 * Sends SMS. Inject this port, never a transport: SMS_TRANSPORT picks the implementation
 * (outbox = development, nothing leaves the server; http = an SMS gateway). Every send is
 * recorded in outbound_messages; a failure is recorded and reported, never thrown.
 */
export abstract class SmsSender {
  /** outbox | http */
  abstract readonly transport: string;
  abstract send(sms: OutgoingSms): Promise<SmsReceipt>;
}

/** Development: the SMS is stored (LOGGED) and logged, so it can be read at GET /admin/outbox. */
@Injectable()
export class OutboxSmsSender extends SmsSender {
  readonly transport = 'outbox';
  private readonly logger = new Logger('Sms');

  constructor(
    private readonly outbox: OutboxRepository,
    private readonly clock: Clock,
  ) {
    super();
  }

  async send(sms: OutgoingSms): Promise<SmsReceipt> {
    const id = await this.outbox.insert({
      channel: 'sms',
      kind: sms.kind,
      recipient: sms.to,
      userId: sms.userId ?? null,
      body: sms.text,
      transport: this.transport,
      status: 'LOGGED',
      createdAt: this.clock.now().toISOString(),
    });
    this.logger.log(`[outbox] ${sms.kind} → ${sms.to}: ${sms.text}`);
    return { id, status: 'LOGGED', transport: this.transport };
  }
}

export type HttpSmsConfig = { url: string; token?: string; from: string };

/**
 * A generic SMS gateway (SMS_TRANSPORT=http): POST SMS_HTTP_URL with
 * {"from", "to", "text", "reference"} and "Authorization: Bearer SMS_HTTP_TOKEN"; any 2xx is SENT.
 * `reference` is the outbound_messages id, so a gateway can drop a repeated request.
 */
@Injectable()
export class HttpSmsSender extends SmsSender {
  readonly transport = 'http';
  private readonly logger = new Logger('Sms');

  constructor(
    private readonly outbox: OutboxRepository,
    private readonly clock: Clock,
    private readonly config: HttpSmsConfig,
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    super();
  }

  async send(sms: OutgoingSms): Promise<SmsReceipt> {
    const id = await this.outbox.insert({
      channel: 'sms',
      kind: sms.kind,
      recipient: sms.to,
      userId: sms.userId ?? null,
      body: sms.text,
      transport: this.transport,
      status: 'FAILED',
      error: 'sending',
      createdAt: this.clock.now().toISOString(),
    });
    try {
      const res = await this.fetchFn(this.config.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(this.config.token ? { Authorization: `Bearer ${this.config.token}` } : {}) },
        body: JSON.stringify({ from: this.config.from, to: sms.to, text: sms.text, reference: id }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`gateway answered ${res.status}`);
      await this.outbox.finish(id, { status: 'SENT', error: '', sentAt: this.clock.now().toISOString() });
      return { id, status: 'SENT', transport: this.transport };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`${sms.kind} → ${sms.to} failed: ${message}`);
      await this.outbox.finish(id, { status: 'FAILED', error: message.slice(0, 500) });
      return { id, status: 'FAILED', transport: this.transport };
    }
  }
}
