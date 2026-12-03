import { Body, Controller, Headers, HttpCode, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { Public } from '../../core/auth/auth.decorators.js';
import { TokenService } from '../../core/auth/token.service.js';
import { LaunchService } from './launch.service.js';

const bodySchema = z.object({
  email: z.string().optional(),
  /** When true, use the Bearer token's e-mail (signed-in guest). */
  user: z.boolean().optional(),
});

@Controller('api/v1')
export class LaunchController {
  constructor(
    private readonly launch: LaunchService,
    private readonly tokens: TokenService,
  ) {}

  /** Coming-soon city: "notify me at launch" (BACKEND_TASKS №72). */
  @Public()
  @Post('cities/:id/launch-subscriptions')
  @HttpCode(201)
  @Throttle({ default: { limit: 10, ttl: 15 * 60_000 } })
  async subscribe(
    @Param('id') id: string,
    @Body({ schema: bodySchema }) body: z.infer<typeof bodySchema>,
    @Headers('authorization') authorization?: string,
  ) {
    let userId: string | undefined;
    let userEmail: string | undefined;
    if (body.user || (authorization?.startsWith('Bearer ') && !body.email)) {
      const header = authorization ?? '';
      if (!header.startsWith('Bearer ')) {
        // Fall through: subscribe() will reject a missing e-mail.
      } else {
        try {
          const claims = await this.tokens.verify(header.slice('Bearer '.length));
          userId = claims.uid;
          userEmail = claims.email;
        } catch {
          // Ignore a bad token when an e-mail is also provided.
        }
      }
    }
    return this.launch.subscribe(id, { email: body.email, userId, userEmail });
  }

  @Public()
  @Post('launch-subscriptions/:token/unsubscribe')
  @HttpCode(200)
  unsubscribe(@Param('token') token: string) {
    return this.launch.unsubscribe(token);
  }
}
