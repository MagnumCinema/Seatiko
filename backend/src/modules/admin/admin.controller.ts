import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type { Env } from '../../config/env.schema.js';
import { type AuthUser, CurrentUser, Roles } from '../../core/auth/auth.decorators.js';
import { badRequest } from '../../core/errors/domain-error.js';
import { Clock, venueLocalTime } from '../../core/time/time.js';
import { SYNC_OBJECTS, type SyncObject } from '../crm/crm.service.js';
import { LaunchService } from '../launch/launch.service.js';
import { AdminService, decodeAuditCursor } from './admin.service.js';
import { pageInfo, parseEnumFilter, parseListQuery, queryValue, type RawQuery } from './domain/list-query.js';
import { parseOverviewPeriod } from './domain/overview-period.js';

const ROLES = ['guest', 'restaurant', 'staff', 'admin'] as const;
const cityAvailableBody = z.object({ available: z.boolean() });
const APPLICATION_STATUSES = ['DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'PUBLISHED'] as const;
const RESERVATION_STATUSES = ['PENDING', 'CONFIRMED', 'CHECKED_IN', 'CANCELLED', 'NO_SHOW'] as const;
const ORDER_STATUSES = ['DRAFT', 'SUBMITTED', 'PREPARING', 'READY', 'SERVED', 'PAID', 'CANCELLED'] as const;

const reason = z.string().trim().min(1, 'reason_required').max(500, 'reason_too_long');
const cancelBody = z.object({ reason });
/** No amount = everything still refundable; the key makes a retried request return the same refund. */
const refundBody = z.object({
  amount: z.number().int('invalid_amount').positive('invalid_amount').optional(),
  reason,
  idempotency_key: z.string().trim().optional(),
});
const pauseBody = z.object({ paused: z.boolean(), reason: z.string().trim().max(500, 'reason_too_long').optional() });
const syncBody = z.object({
  object: z.enum(Object.keys(SYNC_OBJECTS) as [SyncObject, ...SyncObject[]], { message: 'invalid_object' }),
  id: z.string().trim().min(1, 'id_required'),
});

/** `true` / `false` (also 1 / 0) or nothing. */
function boolFilter(raw: RawQuery, key: string): boolean | undefined {
  const v = queryValue(raw, key)?.toLowerCase();
  if (v === undefined || v === '') return undefined;
  if (v === 'true' || v === '1') return true;
  if (v === 'false' || v === '0') return false;
  throw badRequest(`invalid_${key}`);
}

/** A local day (YYYY-MM-DD, venue time zone) as the instant it starts; `next` = the day after. */
function dayStart(raw: RawQuery, key: string, next = false): Date | undefined {
  const v = queryValue(raw, key);
  if (!v) return undefined;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) throw badRequest(`invalid_${key}`);
  return venueLocalTime(Number(m[1]), Number(m[2]), Number(m[3]) + (next ? 1 : 0), 0);
}

const optional = (raw: RawQuery, key: string) => queryValue(raw, key)?.trim() || undefined;

/**
 * Admin console (role admin): reports, operational switches and support actions. Every list takes
 * `q`, its filters, `limit` (1–200) and `cursor` and answers `total` and `next_cursor` (BACKEND_TASKS №75);
 * without `limit` the whole list is returned, as before.
 */
@Roles('admin')
@Controller('api/v1/admin')
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly launch: LaunchService,
    private readonly config: ConfigService<Env, true>,
    private readonly clock: Clock,
  ) {}

  /** ?period=7d|30d|90d or ?from=YYYY-MM-DD&to=YYYY-MM-DD adds the period's figures and trends (BACKEND_TASKS №85). */
  @Get('overview')
  overview(@Query() raw: RawQuery) {
    return this.admin.overview(parseOverviewPeriod(raw, this.clock.now()));
  }

  /**
   * Flip a city's `available` flag (BACKEND_TASKS №72). Turning it on emails every pending
   * launch subscriber once (`city_launch`) and sets `notified_at`.
   */
  @Patch('cities/:id')
  setCityAvailable(@Param('id') id: string, @Body({ schema: cityAvailableBody }) body: z.infer<typeof cityAvailableBody>) {
    return this.launch.setAvailable(id, body.available);
  }

  /** ?q=&role=guest,staff */
  @Get('people')
  async people(@Query() raw: RawQuery) {
    const q = parseListQuery(raw);
    const { rows, total } = await this.admin.people(q, { roles: parseEnumFilter(raw, 'role', ROLES) });
    return { people: rows, crm_object: 'People', ...pageInfo(total, q, rows.length) };
  }

  /** ?q=&status=PUBLISHED&suspended=true|false&booking_paused=true|false */
  @Get('companies')
  async companies(@Query() raw: RawQuery) {
    const q = parseListQuery(raw);
    const { rows, total } = await this.admin.companies(q, {
      statuses: parseEnumFilter(raw, 'status', APPLICATION_STATUSES),
      suspended: boolFilter(raw, 'suspended'),
      bookingPaused: boolFilter(raw, 'booking_paused'),
    });
    return { companies: rows, crm_object: 'Companies', ...pageInfo(total, q, rows.length) };
  }

  /** The restaurant drawer, by application or venue id (BACKEND_TASKS №82). */
  @Get('companies/:id')
  async company(@Param('id') id: string) {
    return { company: await this.admin.company(id) };
  }

  /** `{ paused, reason }`: a reason is required to pause (BACKEND_TASKS №82). */
  @Patch('companies/:id/booking-pause')
  async bookingPause(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body({ schema: pauseBody }) body: z.infer<typeof pauseBody>) {
    return { company: await this.admin.setBookingPause(user.id, id, body.paused, body.reason ?? '') };
  }

  /** ?q=&status=CONFIRMED,PENDING&venue_id=&from=YYYY-MM-DD&to=YYYY-MM-DD (by booking time) */
  @Get('reservations')
  async reservations(@Query() raw: RawQuery) {
    const q = parseListQuery(raw);
    const from = dayStart(raw, 'from');
    const until = dayStart(raw, 'to', true);
    if (from && until && until <= from) throw badRequest('invalid_date');
    const { rows, total } = await this.admin.reservations(q, { statuses: parseEnumFilter(raw, 'status', RESERVATION_STATUSES), venueId: optional(raw, 'venue_id'), from, until });
    return { reservations: rows, crm_object: 'Reservations', ...pageInfo(total, q, rows.length) };
  }

  /** Support cancels a booking with a reason the guest sees (BACKEND_TASKS №83). */
  @Post('reservations/:id/cancel')
  @HttpCode(200)
  async cancelReservation(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body({ schema: cancelBody }) body: z.infer<typeof cancelBody>) {
    return { reservation: await this.admin.cancelReservation(user.id, id, body.reason) };
  }

  /** ?q=&status=PAID&paid=true|false&venue_id= */
  @Get('orders')
  async ordersList(@Query() raw: RawQuery) {
    const q = parseListQuery(raw);
    const { rows, total } = await this.admin.orders(q, { statuses: parseEnumFilter(raw, 'status', ORDER_STATUSES), paid: boolFilter(raw, 'paid'), venueId: optional(raw, 'venue_id') });
    return { orders: rows, ...pageInfo(total, q, rows.length) };
  }

  /** One order with lines, payment, session and booking (BACKEND_TASKS №81). */
  @Get('orders/:id')
  async order(@Param('id') id: string) {
    return { order: await this.admin.order(id) };
  }

  /**
   * Refund an order, full or partial (BACKEND_TASKS №81), through the provider that took the money.
   * `idempotency_key` in the body or the Idempotency-Key header. 409 provider_unavailable while orders
   * are paid at the venue (nothing to return online); 409 not_refundable when nothing is left to return.
   */
  @Post('orders/:id/refund')
  @HttpCode(200)
  refund(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body({ schema: refundBody }) body: z.infer<typeof refundBody>, @Headers('idempotency-key') header?: string) {
    const key = body.idempotency_key || header?.trim() || '';
    if (key.length < 8 || key.length > 200) throw badRequest('invalid_idempotency_key');
    return this.admin.refundOrder(user.id, id, { amount: body.amount, reason: body.reason, idempotencyKey: key });
  }

  /**
   * The platform journal (BACKEND_TASKS №79): admin sign-ins, moderation, suspensions, booking pauses,
   * support cancellations, CRM syncs, role changes and blocks. ?limit=50&cursor=&from=YYYY-MM-DD&to=YYYY-MM-DD
   * &actor=<user id>&action=venue.suspended,crm (a word without a dot = the whole family)&target_type=&target_id=
   */
  @Get('audit')
  audit(@Query() raw: RawQuery) {
    const limitRaw = queryValue(raw, 'limit');
    if (limitRaw !== undefined && !/^\d{1,3}$/.test(limitRaw)) throw badRequest('invalid_limit');
    const limit = limitRaw ? Number(limitRaw) : 50;
    if (limit < 1 || limit > 200) throw badRequest('invalid_limit');
    const from = dayStart(raw, 'from');
    const until = dayStart(raw, 'to', true);
    if (from && until && until <= from) throw badRequest('invalid_date');
    const actions = (queryValue(raw, 'action') ?? '')
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean);
    if (actions.some((a) => !/^[a-z_]+(\.[a-z_]+)*$/.test(a))) throw badRequest('invalid_action');
    const families = actions.filter((a) => !a.includes('.'));
    if (families.length > 1) throw badRequest('invalid_action');
    const cursor = queryValue(raw, 'cursor');
    return this.admin.audit(
      {
        from,
        until,
        actorId: optional(raw, 'actor'),
        actions: actions.filter((a) => a.includes('.')),
        actionPrefix: families[0],
        targetType: optional(raw, 'target_type'),
        targetId: optional(raw, 'target_id'),
        after: cursor ? decodeAuditCursor(cursor) : undefined,
      },
      limit,
    );
  }

  /** Twenty CRM status for the admin console. */
  @Get('crm/status')
  crmStatus() {
    const raw = this.config.get('TWENTY_PUBLIC_URL', { infer: true }) ?? '';
    let crmUrl = '/crm';
    try {
      const u = new URL(raw);
      if (u.host && (u.protocol === 'http:' || u.protocol === 'https:')) crmUrl = u.toString().replace(/\/$/, '');
    } catch {
      // keep /crm
    }
    return this.admin.crmStatus(crmUrl);
  }

  @Post('integrations/twenty/reconcile')
  @HttpCode(200)
  reconcile(@CurrentUser() user: AuthUser) {
    return this.admin.reconcile(user.id);
  }

  /** `{ object: people|companies|reservations, id }`: one object only (BACKEND_TASKS №84). */
  @Post('integrations/twenty/sync')
  @HttpCode(200)
  sync(@CurrentUser() user: AuthUser, @Body({ schema: syncBody }) body: z.infer<typeof syncBody>) {
    return this.admin.syncOne(user.id, body.object, body.id);
  }
}
