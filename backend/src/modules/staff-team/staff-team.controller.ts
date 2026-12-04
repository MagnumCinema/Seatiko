import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { type AuthUser, CurrentUser, Public, Roles } from '../../core/auth/auth.decorators.js';
import { badRequest } from '../../core/errors/domain-error.js';
import { StaffTeamService } from './staff-team.service.js';

const locale = z.enum(['ru', 'ro', 'en'], 'invalid_locale').optional();
const inviteBody = z.object({ email: z.string().min(1), name: z.string().optional(), role: z.string().optional(), locale });
const resendBody = z.object({ locale }).default({});
const approveBody = z.object({ role: z.string().max(64).optional() }).default({});
const tokenBody = z.object({ token: z.string().min(1, 'invalid_invite').max(200, 'invalid_invite') });
const registerBody = tokenBody.extend({
  first_name: z.string('first_name_required').trim().min(1, 'first_name_required').max(80, 'name_too_long'),
  last_name: z.string().trim().max(80, 'name_too_long').optional(),
  password: z.string('password_too_short').min(6, 'password_too_short').max(200, 'password_too_long'),
  locale,
});
const joinBody = z.object({ qr: z.string().min(1, 'invalid_qr').max(400, 'invalid_qr'), name: z.string().trim().max(120, 'name_too_long').optional() });
/** Same limit as sign-up: the public invitation routes are sign-up too. */
const JOIN_LIMIT = { default: { limit: 40, ttl: 60_000 } };
const shiftBody = z.object({
  staff_id: z.string().optional(),
  date: z.string().optional(),
  start_time: z.string().optional(),
  end_time: z.string().optional(),
  note: z.string().optional(),
  /** Create even with under 11 h of rest between working days; the answer carries the warning. */
  allow_short_rest: z.boolean().optional(),
});
const shiftPatchBody = shiftBody.omit({ staff_id: true });
const batchBody = z.object({
  staff_ids: z.array(z.string()).optional(),
  dates: z.array(z.string()).optional(),
  start_time: z.string().optional(),
  end_time: z.string().optional(),
  note: z.string().optional(),
  allow_short_rest: z.boolean().optional(),
});
const copyBody = z.object({ source_start_date: z.string().default(''), target_start_date: z.string().default('') });
const swapBody = z.object({ new_staff_id: z.string().min(1) });
const respondBody = z.object({ status: z.string().min(1), reason: z.string().optional() });
const memberBody = z
  .object({
    role: z.string().min(1).max(64).optional(),
    name: z.string().trim().max(120).optional(),
    phone: z.string().trim().max(32).regex(/^[+\d\s()-]*$/, 'invalid_phone').optional(),
  })
  .refine((b) => b.role !== undefined || b.name !== undefined || b.phone !== undefined, { message: 'bad_request' });
const futureShifts = (v?: string) => (v === 'keep' ? 'keep' : 'delete');
const clockVenueBody = z.object({ venue_id: z.string().min(1) });
const patternStaff = z.array(z.object({ staff_id: z.string().min(1), phase: z.number().int().min(0).max(30).optional() })).max(30);
const patternBody = z.object({
  kind: z.enum(['cycle', 'weekdays']),
  on_days: z.number().int().optional(),
  off_days: z.number().int().optional(),
  weekdays: z.array(z.number().int()).max(7).optional(),
  start_date: z.string(),
  end_date: z.string(),
  start_time: z.string(),
  end_time: z.string(),
  staff: patternStaff,
  note: z.string().max(500).optional(),
  allow_short_rest: z.boolean().optional(),
});
const patternPatchBody = z.object({
  from_date: z.string().optional(),
  end_date: z.string().optional(),
  start_time: z.string().optional(),
  end_time: z.string().optional(),
  staff: patternStaff.optional(),
  note: z.string().max(500).optional(),
  allow_short_rest: z.boolean().optional(),
});

/** Team and schedule in the restaurant cabinet (roles restaurant, admin). */
@Roles('staff', 'restaurant', 'admin')
@Controller('api/v1/restaurant/venues/:venueId')
export class StaffTeamController {
  constructor(private readonly team: StaffTeamService) {}

  @Post('staff/invite')
  async invite(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Body({ schema: inviteBody }) body: z.infer<typeof inviteBody>) {
    return { staff: await this.team.invite(user.id, id, body.email, body.name, body.role, body.locale) };
  }

  /** «Отправить ещё раз» for an invitation by email: a new link, the old one stops working. */
  @Post('staff/:staffId/resend-invite')
  @HttpCode(200)
  async resendInvite(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('staffId') staffId: string, @Body({ schema: resendBody }) body: z.infer<typeof resendBody>) {
    return { staff: await this.team.resendInvite(user.id, id, staffId, body.locale) };
  }

  /** The shift QR to show on a screen: people at the shift scan it and ask to join (BACKEND_TASKS №15). */
  @Get('staff/qr-invite')
  qrInvite(@CurrentUser() user: AuthUser, @Param('venueId') id: string) {
    return this.team.qrInvite(user.id, id);
  }

  /** Accepts someone who scanned the shift QR, in `role` (else the suggested one). */
  @Post('staff/:staffId/approve')
  @HttpCode(200)
  async approve(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('staffId') staffId: string, @Body({ schema: approveBody }) body: z.infer<typeof approveBody>) {
    return { staff: await this.team.approve(user.id, id, staffId, body.role) };
  }

  /** Drops a request to join from the shift QR. */
  @Post('staff/:staffId/decline')
  @HttpCode(200)
  declineJoin(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('staffId') staffId: string) {
    return this.team.declineJoin(user.id, id, staffId);
  }

  @Get('staff')
  async list(@CurrentUser() user: AuthUser, @Param('venueId') id: string) {
    return { staff: await this.team.team(user.id, id) };
  }

  /** ?future_shifts=delete (default) | keep: their shifts from today on go with them (№44). */
  @Delete('staff/:staffId')
  remove(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('staffId') staffId: string, @Query('future_shifts') shifts?: string) {
    return this.team.remove(user.id, id, staffId, futureShifts(shifts));
  }

  /** Role (key from GET roles), name and work phone. */
  @Patch('staff/:staffId')
  async update(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('staffId') staffId: string, @Body({ schema: memberBody }) body: z.infer<typeof memberBody>) {
    if (body.name !== undefined || body.phone !== undefined) await this.team.updateDetails(user.id, id, staffId, { name: body.name, phone: body.phone });
    return { staff: body.role !== undefined ? await this.team.assignRole(user.id, id, staffId, body.role) : await this.team.updateDetails(user.id, id, staffId, {}) };
  }

  /** No access to /staff and no new shifts; history stays. ?future_shifts=delete (default) | keep. */
  @Post('staff/:staffId/deactivate')
  @HttpCode(200)
  deactivate(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('staffId') staffId: string, @Query('future_shifts') shifts?: string) {
    return this.team.deactivate(user.id, id, staffId, futureShifts(shifts));
  }

  @Post('staff/:staffId/reactivate')
  @HttpCode(200)
  async reactivate(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('staffId') staffId: string) {
    return { staff: await this.team.reactivate(user.id, id, staffId) };
  }

  /** Who is on shift now (from open clock events). */
  @Get('staff/on-shift')
  async onShiftNow(@CurrentUser() user: AuthUser, @Param('venueId') id: string) {
    return { staff: await this.team.onShiftNow(user.id, id) };
  }

  /** Clock history of a member; ?from=&to= venue-local YYYY-MM-DD. */
  @Get('staff/:staffId/clock')
  async clockHistory(
    @CurrentUser() user: AuthUser,
    @Param('venueId') id: string,
    @Param('staffId') staffId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return { events: await this.team.clockHistory(user.id, id, staffId, from, to) };
  }

  @Get('shifts')
  async shifts(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Query('role') role?: string) {
    return { shifts: await this.team.shifts(user.id, id, role) };
  }

  @Post('shifts')
  create(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Body({ schema: shiftBody }) body: z.infer<typeof shiftBody>) {
    return this.team.createShift(user.id, id, body);
  }

  /** Date, times or note in one step (checked without the shift itself); a time change asks for confirmation again. */
  @Patch('shifts/:shiftId')
  updateShift(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('shiftId') shiftId: string, @Body({ schema: shiftPatchBody }) body: z.infer<typeof shiftPatchBody>) {
    return this.team.updateShift(user.id, id, shiftId, body);
  }

  @Post('shifts/batch')
  batch(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Body({ schema: batchBody }) body: z.infer<typeof batchBody>) {
    return this.team.batch(user.id, id, body);
  }

  @Post('shifts/copy-week')
  copyWeek(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Body({ schema: copyBody }) body: z.infer<typeof copyBody>) {
    return this.team.copyWeek(user.id, id, body.source_start_date.trim(), body.target_start_date.trim());
  }

  @Post('shifts/:shiftId/swap')
  @HttpCode(200)
  async swap(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('shiftId') shiftId: string, @Body({ schema: swapBody }) body: z.infer<typeof swapBody>) {
    return { shift: await this.team.swap(user.id, id, shiftId, body.new_staff_id) };
  }

  /** Shift series: 2/2, 3/3, any on/off cycle or weekdays (BACKEND_TASKS №32). */
  @Get('shift-patterns')
  async patterns(@CurrentUser() user: AuthUser, @Param('venueId') id: string) {
    return { patterns: await this.team.patterns(user.id, id) };
  }

  @Post('shift-patterns')
  createPattern(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Body({ schema: patternBody }) body: z.infer<typeof patternBody>) {
    return this.team.createPattern(user.id, id, body);
  }

  /** Changes the series from `from_date` (default today): hours, people, end, note. */
  @Patch('shift-patterns/:patternId')
  updatePattern(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('patternId') patternId: string, @Body({ schema: patternPatchBody }) body: z.infer<typeof patternPatchBody>) {
    return this.team.updatePattern(user.id, id, patternId, body);
  }

  /** ?from=YYYY-MM-DD (default today): its shifts from that day go; from its first day the series too. */
  @Delete('shift-patterns/:patternId')
  deletePattern(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('patternId') patternId: string, @Query('from') from?: string) {
    return this.team.deletePattern(user.id, id, patternId, from);
  }

  @Delete('shifts/:shiftId')
  deleteShift(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('shiftId') shiftId: string) {
    return this.team.deleteShift(user.id, id, shiftId);
  }
}

/** The staff member's side: invites and own shifts. */
@Controller('api/v1/staff')
export class StaffSelfController {
  constructor(private readonly team: StaffTeamService) {}

  /** What an invitation link is for (the /staff/join?invite= page); the token travels in the body, not the URL. */
  @Public()
  @Throttle(JOIN_LIMIT)
  @Post('invites/preview')
  @HttpCode(200)
  async invitePreview(@Body({ schema: tokenBody }) body: z.infer<typeof tokenBody>) {
    return { invite: await this.team.invitePreview(body.token) };
  }

  /** «Принять»: the signed-in person joins the team of a link sent to their address. */
  @Post('invites/accept')
  @HttpCode(200)
  async acceptInvite(@CurrentUser() user: AuthUser, @Body({ schema: tokenBody }) body: z.infer<typeof tokenBody>) {
    return { staff: await this.team.acceptInvite(user.id, body.token) };
  }

  /** «Отклонить»: the link is enough, signed in or not; the team managers are told. */
  @Public()
  @Throttle(JOIN_LIMIT)
  @Post('invites/decline')
  @HttpCode(200)
  async declineInvite(@Body({ schema: tokenBody }) body: z.infer<typeof tokenBody>) {
    return { staff: await this.team.declineInvite(body.token) };
  }

  /** Open invitations to the signed-in person's address (the join page without a link). */
  @Get('invites')
  async myInvites(@CurrentUser() user: AuthUser) {
    return { invites: await this.team.myInvites(user.id) };
  }

  /** Sign-up from an invitation link: the account gets the invited address and joins the team. */
  @Public()
  @Throttle(JOIN_LIMIT)
  @Post('accept-invite')
  registerByInvite(@Body({ schema: registerBody }) body: z.infer<typeof registerBody>) {
    return this.team.registerByInvite(body);
  }

  /** Someone at the shift scanned the venue QR: a request for the owner to approve. */
  @Post('request-join')
  async requestJoin(@CurrentUser() user: AuthUser, @Body({ schema: joinBody }) body: z.infer<typeof joinBody>) {
    return { staff: await this.team.requestJoin(user.id, body.qr, body.name) };
  }

  /** «Принять» in the list of one's invitations: any signed-in user, for an invite to their address. */
  @Post('invites/:id/accept')
  @HttpCode(200)
  async accept(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { staff: await this.team.accept(user.id, id) };
  }

  /** «Отклонить» in the list of one's invitations. */
  @Post('invites/:id/decline')
  @HttpCode(200)
  async declineOwn(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { staff: await this.team.declineOwn(user.id, id) };
  }

  @Roles('staff', 'restaurant', 'admin')
  @Get('shifts')
  async mine(@CurrentUser() user: AuthUser) {
    return { shifts: await this.team.myShifts(user.id) };
  }

  @Roles('staff', 'restaurant', 'admin')
  @Post('shifts/:shiftId/respond')
  @HttpCode(200)
  async respond(@CurrentUser() user: AuthUser, @Param('shiftId') shiftId: string, @Body({ schema: respondBody }) body: z.infer<typeof respondBody>) {
    return { shift: await this.team.respond(user.id, shiftId, body.status, body.reason) };
  }

  /** Takes back one's own decline or swap request; the shift returns to its earlier status. */
  @Roles('staff', 'restaurant', 'admin')
  @Post('shifts/:shiftId/withdraw')
  @HttpCode(200)
  async withdraw(@CurrentUser() user: AuthUser, @Param('shiftId') shiftId: string) {
    return { shift: await this.team.withdraw(user.id, shiftId) };
  }

  /** Own clock status at a venue (BACKEND_TASKS №44). */
  @Roles('staff', 'restaurant', 'admin')
  @Get('clock')
  myClock(@CurrentUser() user: AuthUser, @Query('venue_id') venueId?: string) {
    if (!venueId?.trim()) throw badRequest('bad_request');
    return this.team.myClock(user.id, venueId.trim());
  }

  @Roles('staff', 'restaurant', 'admin')
  @Post('clock-in')
  @HttpCode(200)
  clockIn(@CurrentUser() user: AuthUser, @Body({ schema: clockVenueBody }) body: z.infer<typeof clockVenueBody>) {
    return this.team.clockIn(user.id, body.venue_id);
  }

  @Roles('staff', 'restaurant', 'admin')
  @Post('clock-out')
  @HttpCode(200)
  clockOut(@CurrentUser() user: AuthUser, @Body({ schema: clockVenueBody }) body: z.infer<typeof clockVenueBody>) {
    return this.team.clockOut(user.id, body.venue_id);
  }
}
