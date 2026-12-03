import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { type AuthUser, CurrentUser, Public } from '../../core/auth/auth.decorators.js';
import { ReviewsService } from './reviews.service.js';

const createBody = z.object({
  reservation_id: z.string().min(1),
  rating: z.number().int(),
  text: z.string().optional(),
  lang: z.string().min(2).max(2),
});

@Controller('api/v1')
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Public()
  @Get('venues/:id/reviews')
  list(@Param('id') id: string, @Query() q: Record<string, string | undefined>) {
    return this.reviews.list(id, q);
  }

  @Post('venues/:id/reviews')
  @HttpCode(201)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  create(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body({ schema: createBody }) body: z.infer<typeof createBody>) {
    return this.reviews.create(user.id, id, body);
  }
}
