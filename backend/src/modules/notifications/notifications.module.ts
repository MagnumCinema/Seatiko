import { Global, Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsRepository } from './notifications.repository.js';
import { NotificationsService } from './notifications.service.js';
import { OwnerNotifier } from './owner-notifier.js';

/** In-app notifications; global because every booking flow sends them. */
@Global()
@Module({
  controllers: [NotificationsController],
  providers: [NotificationsRepository, NotificationsService, OwnerNotifier],
  exports: [NotificationsService, OwnerNotifier],
})
export class NotificationsModule {}
