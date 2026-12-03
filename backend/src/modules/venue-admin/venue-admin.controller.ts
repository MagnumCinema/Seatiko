import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { type AuthUser, CurrentUser, Roles } from '../../core/auth/auth.decorators.js';
import { parseReservationQuery } from './domain/reservation-list.js';
import { VenueAdminService } from './venue-admin.service.js';

const tablesBody = z.object({
  tables: z.array(z.object({ number: z.number().int(), seats: z.number().int(), x: z.number().default(0), y: z.number().default(0), zone: z.string().optional() })),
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
    return { tables: await this.venues.replaceTables(user.id, id, body.tables) };
  }

  @Get('venues/:venueId/qr')
  async qr(@CurrentUser() user: AuthUser, @Param('venueId') id: string) {
    return { tables: await this.venues.qr(user.id, id) };
  }

  @Post('venues/:venueId/qr/regenerate')
  @HttpCode(200)
  async regenerate(@CurrentUser() user: AuthUser, @Param('venueId') id: string) {
    return { tables: await this.venues.regenerateQr(user.id, id) };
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
