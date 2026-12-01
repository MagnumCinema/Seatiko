import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { type AuthUser, CurrentUser, Public, Roles } from '../../core/auth/auth.decorators.js';
import { publicSupportBody, supportBody } from './domain/support-rules.js';
import { SupportService } from './support.service.js';

// A form, not a chat: a few requests per person is plenty and keeps spam out of the CRM.
const SUPPORT_LIMIT = { default: { limit: 10, ttl: 15 * 60_000 } };

@Controller('api/v1')
export class SupportController {
  constructor(private readonly support: SupportService) {}

  /** A signed-in guest, owner or staff member writes to support. */
  @Post('support')
  @HttpCode(201)
  @Throttle(SUPPORT_LIMIT)
  async create(@CurrentUser() user: AuthUser, @Body({ schema: supportBody }) body: z.infer<typeof supportBody>) {
    return { support_request: await this.support.create(user.id, body) };
  }

  /** A visitor without an account leaves an e-mail to answer to. */
  @Public()
  @Post('public/support')
  @HttpCode(201)
  @Throttle(SUPPORT_LIMIT)
  async createPublic(@Body({ schema: publicSupportBody }) body: z.infer<typeof publicSupportBody>) {
    return { support_request: await this.support.create('', body) };
  }

  @Get('me/support')
  async mine(@CurrentUser() user: AuthUser) {
    return { support_requests: await this.support.mine(user.id) };
  }

  /** The team works requests in the CRM; this list is the admin fallback. */
  @Roles('admin')
  @Get('admin/support')
  async all() {
    return { support_requests: await this.support.all() };
  }
}
