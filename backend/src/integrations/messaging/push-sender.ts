import { Injectable, Logger } from '@nestjs/common';
import webpush from 'web-push';
import { Clock } from '../../core/time/time.js';
import type { MailStatus } from './mailer.js';
import { OutboxRepository } from './outbox.repository.js';

/** A browser's push subscription (PushSubscription.toJSON() on the site). */
export type PushTarget = { id: string; endpoint: string; p256dh: string; auth: string };

/** What the service worker shows: it localises by `kind` and opens `url` on click. */
export type PushPayload = {
  kind: string;
  venue_id?: string;
  /** A short line in the recipient's language, shown as is when the worker does not know the kind. */
  title: string;
  body?: string;
  /** Site path to open: /staff?venue=…&tab=calls */
  url?: string;
  /** Same tag replaces an earlier notification (one per call, order…). */
  tag?: string;
  data?: Record<string, unknown>;
};

export type OutgoingPush = { target: PushTarget; payload: PushPayload; userId?: string };

/** GONE: the browser unsubscribed (404 / 410) — forget the subscription. */
export type PushReceipt = { id: string; status: MailStatus | 'GONE'; transport: string };

/**
 * Sends web push (BACKEND_TASKS №55). Inject this port: PUSH_TRANSPORT picks the implementation
 * (outbox = development, nothing leaves the server; webpush = VAPID). Every send is recorded in
 * outbound_messages (recipient = the subscription id); failures are reported, never thrown.
 */
export abstract class PushSender {
  /** outbox | webpush */
  abstract readonly transport: string;
  /** The VAPID public key browsers subscribe with; '' when pushes are only recorded. */
  abstract readonly publicKey: string;
  abstract send(push: OutgoingPush): Promise<PushReceipt>;
}

const record = (push: OutgoingPush, transport: string, status: string, createdAt: string, error = '') => ({
  channel: 'push',
  kind: push.payload.kind,
  recipient: push.target.id,
  userId: push.userId ?? null,
  subject: push.payload.title,
  body: JSON.stringify(push.payload),
  transport,
  status,
  error,
  createdAt,
});

/** Development: the push is stored (LOGGED) and logged; browsers get nothing. */
@Injectable()
export class OutboxPushSender extends PushSender {
  readonly transport = 'outbox';
  readonly publicKey = '';
  private readonly logger = new Logger('Push');

  constructor(
    private readonly outbox: OutboxRepository,
    private readonly clock: Clock,
  ) {
    super();
  }

  async send(push: OutgoingPush): Promise<PushReceipt> {
    const id = await this.outbox.insert(record(push, this.transport, 'LOGGED', this.clock.now().toISOString()));
    this.logger.log(`[outbox] ${push.payload.kind} → ${push.userId ?? push.target.id}: ${push.payload.title}`);
    return { id, status: 'LOGGED', transport: this.transport };
  }
}

export type VapidConfig = { publicKey: string; privateKey: string; subject: string };
type WebPushClient = Pick<typeof webpush, 'sendNotification'>;

/** Real delivery to the browser's push service with the VAPID keys (PUSH_TRANSPORT=webpush). */
@Injectable()
export class WebPushSender extends PushSender {
  readonly transport = 'webpush';
  readonly publicKey: string;
  private readonly logger = new Logger('Push');

  constructor(
    private readonly outbox: OutboxRepository,
    private readonly clock: Clock,
    private readonly vapid: VapidConfig,
    private readonly client: WebPushClient = webpush,
  ) {
    super();
    this.publicKey = vapid.publicKey;
  }

  async send(push: OutgoingPush): Promise<PushReceipt> {
    const id = await this.outbox.insert(record(push, this.transport, 'FAILED', this.clock.now().toISOString(), 'sending'));
    try {
      await this.client.sendNotification(
        { endpoint: push.target.endpoint, keys: { p256dh: push.target.p256dh, auth: push.target.auth } },
        JSON.stringify(push.payload),
        { vapidDetails: this.vapid, TTL: 15 * 60, urgency: 'high', timeout: 10_000 },
      );
      await this.outbox.finish(id, { status: 'SENT', error: '', sentAt: this.clock.now().toISOString() });
      return { id, status: 'SENT', transport: this.transport };
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      const message = error instanceof Error ? error.message : String(error);
      const gone = status === 404 || status === 410;
      if (!gone) this.logger.error(`${push.payload.kind} → ${push.target.id} failed: ${message}`);
      await this.outbox.finish(id, { status: 'FAILED', error: (gone ? 'gone' : message).slice(0, 500) });
      return { id, status: gone ? 'GONE' : 'FAILED', transport: this.transport };
    }
  }
}
