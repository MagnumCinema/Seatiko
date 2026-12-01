import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { type AuthUser, CurrentUser, Roles } from '../../core/auth/auth.decorators.js';
import { OwnershipService } from './ownership.service.js';

const offerBody = z.object({
  email: z.string().min(1).max(254),
  /** The role the current owner keeps in the team (co_owner, manager…); empty — they leave. */
  keep_role: z.string().max(64).optional(),
});

/** The owner's side (BACKEND_TASKS №21): offer the venue to another account, see and cancel offers. */
@Roles('restaurant', 'admin')
@Controller('api/v1/restaurant/applications/:id/ownership-transfers')
export class OwnershipController {
  constructor(private readonly ownership: OwnershipService) {}

  @Post()
  async offer(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body({ schema: offerBody }) body: z.infer<typeof offerBody>) {
    return { transfer: await this.ownership.offer(user.id, id, body) };
  }

  @Get()
  async list(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { transfers: await this.ownership.list(user.id, id) };
  }

  @Delete(':transferId')
  async cancel(@CurrentUser() user: AuthUser, @Param('id') id: string, @Param('transferId') transferId: string) {
    return { transfer: await this.ownership.cancel(user.id, id, transferId) };
  }
}

/** The recipient's side: any signed-in account (a guest becomes an owner on acceptance). */
@Controller('api/v1/me/ownership-transfers')
export class MyOwnershipController {
  constructor(private readonly ownership: OwnershipService) {}

  @Get()
  async incoming(@CurrentUser() user: AuthUser) {
    return { transfers: await this.ownership.incoming(user.id) };
  }

  @Post(':id/accept')
  @HttpCode(200)
  async accept(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { transfer: await this.ownership.accept(user.id, id) };
  }

  @Post(':id/decline')
  @HttpCode(200)
  async decline(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { transfer: await this.ownership.decline(user.id, id) };
  }
}
