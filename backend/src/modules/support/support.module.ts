import { Module } from '@nestjs/common';
import { SupportController } from './support.controller.js';
import { SupportRepository } from './support.repository.js';
import { SupportService } from './support.service.js';

/** Requests to Seatiko support from the site's form (TWENTY_PLAN T4). */
@Module({ controllers: [SupportController], providers: [SupportRepository, SupportService], exports: [SupportRepository] })
export class SupportModule {}
