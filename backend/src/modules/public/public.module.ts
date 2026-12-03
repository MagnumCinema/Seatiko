import { Module } from '@nestjs/common';
import { OpenPlacesModule } from '../open-places/open-places.module.js';
import { PublicController } from './public.controller.js';
import { PublicService } from './public.service.js';

@Module({
  imports: [OpenPlacesModule],
  controllers: [PublicController],
  providers: [PublicService],
})
export class PublicModule {}
