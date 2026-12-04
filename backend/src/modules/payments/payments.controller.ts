import { Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../../core/auth/auth.decorators.js';
import { PaymentsService } from './payments.service.js';

/** Payment methods in use and the providers' callbacks (BACKEND_TASKS №6, docs/PAYMENTS.md). */
@Public()
@Controller('api/v1/payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  /** How guests can pay now: `venue` only until an online provider is connected. */
  @Get('methods')
  methods() {
    return this.payments.methods();
  }

  /** Signed by the provider over the raw body; 404 for a provider without webhooks (venue). */
  @Post('webhook/:provider')
  @HttpCode(200)
  webhook(@Param('provider') provider: string, @Req() req: Request & { rawBody?: Buffer }, @Query() query: Record<string, unknown>) {
    const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
    return this.payments.handleWebhook(provider, {
      headers: req.headers,
      rawBody,
      query,
    });
  }
}
