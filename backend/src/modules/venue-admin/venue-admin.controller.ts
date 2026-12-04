import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { type AuthUser, CurrentUser, Roles } from '../../core/auth/auth.decorators.js';
import { floorLayoutSchema } from './domain/floor-layout.js';
import { parseReservationQuery } from './domain/reservation-list.js';
import { VenueAdminService } from './venue-admin.service.js';

const printQuery = z.object({
  format: z.enum(['pdf', 'html']).default('pdf'),
  lang: z.enum(['ru', 'en', 'ro']).default('ru'),
  plan: z.enum(['0', '1', 'true', 'false']).optional(),
});
const tablesBody = z.object({
  tables: z.array(z.object({ number: z.number().int(), seats: z.number().int(), x: z.number().default(0), y: z.number().default(0), zone: z.string().optional() })).max(300),
  /** Bar, kitchen, entrance and rotation (BACKEND_TASKS №28); left out = the stored layout stays. */
  layout: floorLayoutSchema.optional(),
});
const rulesBody = z.object({
  booking_interval_min: z.number().int().optional(),
  hold_minutes: z.number().int().optional(),
  allow_preorder: z.boolean().optional(),
  // null = back to the venue default; 0 is a real zero.
  preorder_lead_min: z.number().int().nullable().optional(),
  session_start_before_min: z.number().int().optional(),
  release_before_min: z.number().int().optional(),
  max_late_arrival_min: z.number().int().nullable().optional(),
  // From this many guests bookings wait for confirmation; null = all confirmed at once.
  confirm_min_guests: z.number().int().nullable().optional(),
  // Pause / resume online booking (guests see booking_disabled_reason paused_by_owner).
  booking_paused: z.boolean().optional(),
  // Minutes a guest called from the waitlist has to come; null = 10.
  waitlist_call_min: z.number().int().nullable().optional(),
  // BACKEND_TASKS №39–41: null = back to the Seatiko default.
  booking_horizon_days: z.number().int().nullable().optional(),
  min_notice_min: z.number().int().nullable().optional(),
  min_party_size: z.number().int().nullable().optional(),
  max_party_size: z.number().int().nullable().optional(),
  turnover_buffer_min: z.number().int().nullable().optional(),
  free_cancel_before_min: z.number().int().nullable().optional(),
  // After N no-shows in 180 days; null = default 3; 1–20 (use action off to disable) (BACKEND_TASKS №41).
  no_show_limit: z.number().int().min(1).max(20).nullable().optional(),
  // off | confirm | block; null = default confirm.
  no_show_limit_action: z.enum(['off', 'confirm', 'block']).nullable().optional(),
  // MDL guests pay online to hold a booking; 0 = none. 409 provider_unavailable until online payments are connected.
  deposit_amount: z.number().int().optional(),
  visit_duration_min: z.number().int().optional(),
  max_visit_duration_min: z.number().int().optional(),
});

/** The owner's venue cabinet (roles restaurant, admin); the menu is in the menu module. */
@Roles('staff', 'restaurant', 'admin')
@Controller('api/v1/restaurant')
export class VenueAdminController {
  constructor(private readonly venues: VenueAdminService) {}

  /** ?venue_id, from / to (venue days), status (comma list), updated_since, limit + cursor (BACKEND_TASKS №29). */
  @Get('reservations')
  reservations(@CurrentUser() user: AuthUser, @Query() q: Record<string, string | undefined>) {
    return this.venues.reservations(user.id, parseReservationQuery(q));
  }

  @Put('venues/:venueId/tables')
  async tables(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Body({ schema: tablesBody }) body: z.infer<typeof tablesBody>) {
    return this.venues.replaceTables(user.id, id, body.tables, body.layout);
  }

  /** Tables with QR tokens and the floor layout; for an unpublished application its draft plan. */
  @Get('venues/:venueId/qr')
  qr(@CurrentUser() user: AuthUser, @Param('venueId') id: string) {
    return this.venues.qr(user.id, id);
  }

  /** BACKEND_TASKS №27: ?format=pdf|html (pdf), lang=ru|en|ro (ru), plan=1 adds the floor plan page. */
  @Get('venues/:venueId/qr/print')
  async qrPrint(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Query({ schema: printQuery }) q: z.infer<typeof printQuery>) {
    const sheet = await this.venues.qrSheet(user.id, id, { format: q.format, lang: q.lang, plan: q.plan === '1' || q.plan === 'true' });
    const body = typeof sheet.body === 'string' ? sheet.body : new Uint8Array(sheet.body);
    return new Response(body, {
      headers: {
        'Content-Type': sheet.type,
        'Content-Disposition': `${sheet.type === 'application/pdf' ? 'attachment' : 'inline'}; filename="${sheet.file}"`,
        'Cache-Control': 'private, no-store',
      },
    });
  }

  @Post('venues/:venueId/qr/regenerate')
  @HttpCode(200)
  regenerate(@CurrentUser() user: AuthUser, @Param('venueId') id: string) {
    return this.venues.regenerateQr(user.id, id);
  }

  @Patch('venues/:venueId/booking-rules')
  async rules(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Body({ schema: rulesBody }) body: z.infer<typeof rulesBody>) {
    return { venue: await this.venues.updateRules(user.id, id, body) };
  }

  @Get('venues/:venueId/analytics')
  async analytics(@CurrentUser() user: AuthUser, @Param('venueId') id: string) {
    return { analytics: await this.venues.analytics(user.id, id) };
  }
}
