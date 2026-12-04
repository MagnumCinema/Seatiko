import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { ReviewsModule } from '../reviews/reviews.module.js';
import { GuestRequestsService } from './guest-requests.service.js';
import { NoShowJob } from './no-show.job.js';
import { PreorderKitchenJob } from './preorder-kitchen.job.js';
import { PreordersService } from './preorders.service.js';
import { ReservationsController } from './reservations.controller.js';
import { ReservationsRepository } from './reservations.repository.js';
import { ReservationsService } from './reservations.service.js';
import { VenueReservationsController } from './venue-reservations.controller.js';

/** Guest bookings: reservations, preorders, event requests and table watches. */
@Module({
  imports: [CatalogModule, ReviewsModule],
  controllers: [ReservationsController, VenueReservationsController],
  providers: [ReservationsRepository, ReservationsService, PreordersService, GuestRequestsService, PreorderKitchenJob, NoShowJob],
  exports: [ReservationsService],
})
export class ReservationsModule {}
