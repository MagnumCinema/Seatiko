import { Body, Controller, Delete, Get, HttpCode, Post, Query, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { type AuthUser, CurrentUser, Roles } from '../../core/auth/auth.decorators.js';
import { badRequest } from '../../core/errors/domain-error.js';
import { Clock, formatDbTime } from '../../core/time/time.js';
import type { Env } from '../../config/env.schema.js';
import { PushSender } from '../../integrations/messaging/push-sender.js';
import { VenueAccessService } from '../venue-access/venue-access.service.js';
import { validPushEndpoint } from './domain/push-copy.js';
import { type LiveEvent, LiveFeed, type LiveKind } from './live-feed.service.js';
import { StaffLiveRepository } from './staff-live.repository.js';

/** Keeps proxies from closing an idle stream. */
const HEARTBEAT_MS = 25_000;
/** A member taken off the team stops receiving within this time. */
const RECHECK_MS = 60_000;

/** What each kind of change needs (BACKEND_TASKS №20); tables are seen by everyone at the panel. */
const KIND_RIGHTS: Record<LiveKind, string[]> = {
  call: ['floor.calls'],
  order: ['floor.orders'],
  waitlist: ['floor.waitlist'],
  table: [],
  reservation: ['floor.tables', 'venue.reservations'],
};

const base64url = (min: number, max: number) => z.string().regex(/^[A-Za-z0-9_-]+=*$/, 'invalid_subscription').min(min, 'invalid_subscription').max(max, 'invalid_subscription');
const subscribeBody = z.object({
  endpoint: z.string().max(2048, 'invalid_subscription').refine(validPushEndpoint, 'invalid_endpoint'),
  keys: z.object({ p256dh: base64url(80, 100), auth: base64url(16, 32) }, 'invalid_subscription'),
});
const unsubscribeBody = z.object({ endpoint: z.string().min(1, 'invalid_subscription').max(2048, 'invalid_subscription') });

/**
 * Live updates for the staff panel (BACKEND_TASKS №55): Server-Sent Events of a venue's floor and
 * the browser push subscriptions of the signed-in person.
 */
@Controller('api/v1')
export class StaffLiveController {
  private readonly maxStreamMs: number;

  constructor(
    private readonly feed: LiveFeed,
    private readonly access: VenueAccessService,
    private readonly repo: StaffLiveRepository,
    private readonly push: PushSender,
    private readonly clock: Clock,
    config: ConfigService<Env, true>,
  ) {
    this.maxStreamMs = config.get('SSE_MAX_STREAM_SECONDS', { infer: true }) * 1000;
  }

  /**
   * GET /staff/stream?venue_id= — `ready` once listening (load the lists then), then one event per change:
   * `call` (created / accepted / done), `order`, `waitlist`, `table`, `reservation` with
   * {id, op, status}; only the kinds the person's role may see. `resync` — events may have been lost,
   * reload everything. Ends after SSE_MAX_STREAM_SECONDS when set; the client reconnects.
   */
  @Roles('staff', 'restaurant', 'admin')
  @Get('staff/stream')
  async stream(@CurrentUser() user: AuthUser, @Query('venue_id') venueId: string | undefined, @Req() req: Request, @Res() res: Response): Promise<void> {
    await this.access.requireStaff(user.id, venueId);
    const kinds = await this.visibleKinds(user.id, venueId!);
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no'); // nginx: do not buffer the stream
    res.flushHeaders();

    const write = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const sub = this.feed.watch(venueId!).subscribe((e: LiveEvent) => {
      if (e.kind === 'resync') write('resync', { venue_id: venueId });
      else if (kinds.has(e.kind)) write(e.kind, { id: e.id, op: e.op, status: e.status, venue_id: e.venue_id });
    });
    let closed = false;
    const beat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
    // Someone deactivated or removed meanwhile stops getting the floor.
    const recheck = setInterval(() => {
      this.access.requireStaff(user.id, venueId).catch(() => close());
    }, RECHECK_MS);
    let expire: NodeJS.Timeout | undefined;
    const close = () => {
      if (closed) return;
      closed = true;
      clearInterval(beat);
      clearInterval(recheck);
      clearTimeout(expire);
      sub.unsubscribe();
      res.end();
    };
    if (this.maxStreamMs > 0) expire = setTimeout(close, this.maxStreamMs);
    req.on('close', close);
    await this.feed.whenListening();
    if (!closed) write('ready', { venue_id: venueId, kinds: [...kinds], at: this.clock.now().toISOString() });
  }

  private async visibleKinds(userId: string, venueId: string): Promise<Set<LiveKind>> {
    const standing = await this.access.standing(userId, venueId);
    const rights = standing?.permissions ?? new Set<string>();
    return new Set((Object.keys(KIND_RIGHTS) as LiveKind[]).filter((k) => !KIND_RIGHTS[k].length || KIND_RIGHTS[k].some((r) => rights.has(r))));
  }

  /** Whether pushes really reach browsers, and the VAPID key to subscribe with. */
  @Get('me/push')
  config() {
    return { enabled: this.push.transport === 'webpush', public_key: this.push.publicKey, transport: this.push.transport };
  }

  /** Saves this browser's PushSubscription (endpoint of a known push service, keys) for the signed-in person. */
  @Post('me/push/subscriptions')
  async subscribe(@CurrentUser() user: AuthUser, @Req() req: Request, @Body({ schema: subscribeBody }) body: z.infer<typeof subscribeBody>) {
    const ua = String(req.headers['user-agent'] ?? '').slice(0, 300);
    const row = await this.repo.subscribe(user.id, { endpoint: body.endpoint, p256dh: body.keys.p256dh, auth: body.keys.auth, userAgent: ua }, this.clock.now().toISOString());
    return { subscription: { id: row.id, endpoint: row.endpoint, created_at: formatDbTime(row.createdAt) } };
  }

  /** Forgets this browser (the person turned notifications off or signs out). */
  @Delete('me/push/subscriptions')
  @HttpCode(200)
  async unsubscribe(@CurrentUser() user: AuthUser, @Body() raw: unknown) {
    const body = unsubscribeBody.safeParse(raw ?? {});
    if (!body.success) throw badRequest('invalid_subscription');
    return { ok: true, removed: await this.repo.unsubscribe(user.id, body.data.endpoint) };
  }
}
