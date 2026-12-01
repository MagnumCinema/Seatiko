import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { type AuthUser, CurrentUser, Roles } from '../../core/auth/auth.decorators.js';
import { cleanNotes, MAX_NOTES_LENGTH } from './domain/rules.js';
import { ReservationsService } from './reservations.service.js';

/** The reason the guest reads: cleaned like a booking comment, required, at most 300 characters. */
const reasonBody = z.object({
  reason: z
    .string('reason_required')
    .transform(cleanNotes)
    .refine((s) => s.length > 0, 'reason_required')
    .refine((s) => s.length <= MAX_NOTES_LENGTH, 'reason_too_long'),
});

/**
 * The venue's actions on a booking (BACKEND_TASKS №22): cancel with a reason, seat a guest who came
 * without scanning the QR, mark a no-show. Owner of the venue or admin.
 */
@Roles('staff', 'restaurant', 'admin')
@Controller('api/v1/restaurant/reservations')
export class VenueReservationsController {
  constructor(private readonly reservations: ReservationsService) {}

  /** A booking that waited for the venue (PENDING) is confirmed; the guest is told. */
  @Post(':id/confirm')
  @HttpCode(200)
  async confirm(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { reservation: await this.reservations.confirmByVenue(user.id, id) };
  }

  /** A booking that waited for the venue (PENDING) is declined with a reason the guest sees. */
  @Post(':id/decline')
  @HttpCode(200)
  async decline(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body({ schema: reasonBody }) body: z.infer<typeof reasonBody>) {
    return { reservation: await this.reservations.declineByVenue(user.id, id, body.reason) };
  }

  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body({ schema: reasonBody }) body: z.infer<typeof reasonBody>) {
    return { reservation: await this.reservations.cancelByVenue(user.id, id, body.reason) };
  }

  @Post(':id/seat')
  @HttpCode(200)
  async seat(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { reservation: await this.reservations.seatByVenue(user.id, id) };
  }

  @Post(':id/no-show')
  @HttpCode(200)
  async noShow(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { reservation: await this.reservations.noShowByVenue(user.id, id) };
  }
}
