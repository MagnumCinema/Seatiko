import { Module } from '@nestjs/common';
import { LiveFeed } from './live-feed.service.js';
import { StaffLiveController } from './staff-live.controller.js';
import { StaffLiveRepository } from './staff-live.repository.js';
import { StaffPushService } from './staff-push.service.js';

/** Live updates and push for the staff panel (BACKEND_TASKS №55). */
@Module({
  controllers: [StaffLiveController],
  providers: [LiveFeed, StaffLiveRepository, StaffPushService],
})
export class StaffLiveModule {}
