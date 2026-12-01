import { Module } from '@nestjs/common';
import { VenueRolesModule } from '../venue-roles/venue-roles.module.js';
import { MyOwnershipController, OwnershipController } from './ownership.controller.js';
import { OwnershipRepository } from './ownership.repository.js';
import { OwnershipService } from './ownership.service.js';

/** Handing a venue over to another account and the co-owner role (BACKEND_TASKS №21). */
@Module({
  imports: [VenueRolesModule],
  controllers: [OwnershipController, MyOwnershipController],
  providers: [OwnershipRepository, OwnershipService],
})
export class OwnershipModule {}
