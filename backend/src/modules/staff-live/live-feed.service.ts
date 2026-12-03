import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import { filter, Observable, Subject } from 'rxjs';
import type { Env } from '../../config/env.schema.js';

/** The Postgres channel the triggers of migration 0030_staff_live announce changes on. */
export const LIVE_CHANNEL = 'seatiko_live';

export const LIVE_KINDS = ['call', 'order', 'waitlist', 'table', 'reservation'] as const;
export type LiveKind = (typeof LIVE_KINDS)[number];

/** One change of the floor, as the trigger sends it; `resync` = changes may have been missed, reload. */
export type LiveEvent =
  | { kind: LiveKind; venue_id: string; id: string; op: 'insert' | 'update' | 'delete'; status: string }
  | { kind: 'resync'; venue_id: '*' };

/** Parses one NOTIFY payload; undefined for anything unexpected. */
export function parseLiveEvent(payload: string | undefined): LiveEvent | undefined {
  if (!payload) return undefined;
  try {
    const e = JSON.parse(payload) as Record<string, unknown>;
    if (typeof e.venue_id !== 'string' || typeof e.id !== 'string' || !(LIVE_KINDS as readonly string[]).includes(String(e.kind))) return undefined;
    const op = e.op === 'insert' || e.op === 'delete' ? e.op : 'update';
    return { kind: e.kind as LiveKind, venue_id: e.venue_id, id: e.id, op, status: typeof e.status === 'string' ? e.status : '' };
  } catch {
    return undefined;
  }
}

const IDLE_CLOSE_MS = 30_000;
const MAX_BACKOFF_MS = 30_000;

/**
 * Live changes of venues' floors (BACKEND_TASKS №55) for the staff stream. Database triggers NOTIFY
 * every committed change of calls, orders, the waitlist, tables and bookings, whichever code path or
 * API instance made it; this service LISTENs on one dedicated connection while anyone watches and
 * fans the events out. After a reconnect it sends `resync`, because NOTIFYs in between are lost.
 */
@Injectable()
export class LiveFeed implements OnModuleDestroy {
  private readonly logger = new Logger(LiveFeed.name);
  private readonly events = new Subject<LiveEvent>();
  private client?: Client;
  private connecting?: Promise<void>;
  private watchers = 0;
  private idleTimer?: NodeJS.Timeout;
  private retryTimer?: NodeJS.Timeout;
  private backoffMs = 1_000;
  private stopped = false;
  private readonly url: string;

  constructor(config: ConfigService<Env, true>) {
    this.url = config.get('DATABASE_URL', { infer: true });
  }

  /** Changes of one venue (and resyncs) while subscribed; the connection opens with the first watcher. */
  watch(venueId: string): Observable<LiveEvent> {
    return new Observable<LiveEvent>((subscriber) => {
      this.watchers++;
      clearTimeout(this.idleTimer);
      void this.connect();
      const sub = this.events.pipe(filter((e) => e.venue_id === venueId || e.venue_id === '*')).subscribe(subscriber);
      return () => {
        sub.unsubscribe();
        this.watchers--;
        if (this.watchers <= 0) {
          this.watchers = 0;
          this.idleTimer = setTimeout(() => void this.disconnect(), IDLE_CLOSE_MS);
        }
      };
    });
  }

  /** Resolves once the LISTEN connection is up (or its attempt failed): send `ready` after it, so nothing is missed. */
  whenListening(): Promise<void> {
    return this.connect();
  }

  /** True while the LISTEN connection is up (for tests and health). */
  get listening(): boolean {
    return Boolean(this.client) && !this.connecting;
  }

  private connect(): Promise<void> {
    if (this.client || this.connecting || this.stopped) return this.connecting ?? Promise.resolve();
    const client = new Client({ connectionString: this.url, application_name: 'seatiko-live' });
    this.connecting = (async () => {
      try {
        client.on('notification', (msg) => {
          if (msg.channel !== LIVE_CHANNEL) return;
          const event = parseLiveEvent(msg.payload);
          if (event) this.events.next(event);
        });
        client.on('error', (error) => this.lost(client, error));
        client.on('end', () => this.lost(client));
        await client.connect();
        await client.query(`LISTEN ${LIVE_CHANNEL}`);
        const reconnected = this.backoffMs > 1_000;
        this.client = client;
        this.backoffMs = 1_000;
        if (reconnected) this.events.next({ kind: 'resync', venue_id: '*' });
      } catch (error) {
        this.logger.warn(`live feed: ${error instanceof Error ? error.message : String(error)}`);
        await client.end().catch(() => undefined);
        this.retry();
      } finally {
        this.connecting = undefined;
      }
    })();
    return this.connecting;
  }

  private lost(client: Client, error?: Error) {
    if (this.client !== client) return;
    this.client = undefined;
    if (error) this.logger.warn(`live feed lost: ${error.message}`);
    void client.end().catch(() => undefined);
    this.retry();
  }

  private retry() {
    if (this.stopped || this.watchers <= 0 || this.retryTimer) return;
    const wait = this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, MAX_BACKOFF_MS);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      void this.connect();
    }, wait);
  }

  private async disconnect() {
    if (this.watchers > 0) return;
    const client = this.client;
    this.client = undefined;
    await client?.end().catch(() => undefined);
  }

  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.idleTimer);
    clearTimeout(this.retryTimer);
    this.events.complete();
    await this.connecting;
    await this.client?.end().catch(() => undefined);
    this.client = undefined;
  }
}
