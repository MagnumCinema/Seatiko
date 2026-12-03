import { Controller, Get, Header } from '@nestjs/common';
import { Public } from '../../core/auth/auth.decorators.js';
import { PublicService } from './public.service.js';

@Public()
@Controller('api/v1/public')
export class PublicController {
  constructor(private readonly publicApi: PublicService) {}

  /** Average rating, published and bookable venue counts for the home hero (BACKEND_TASKS №57). */
  @Get('stats')
  @Header('Cache-Control', 'public, max-age=60')
  stats() {
    return this.publicApi.stats();
  }

  /** Footer system status: ok / degraded / down per service (BACKEND_TASKS №59). */
  @Get('status')
  @Header('Cache-Control', 'public, max-age=30')
  status() {
    return this.publicApi.status();
  }
}
