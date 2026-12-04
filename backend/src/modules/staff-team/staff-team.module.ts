import { Module } from '@nestjs/common';
import { VenueRolesModule } from '../venue-roles/venue-roles.module.js';
import { StaffClockJob } from './staff-clock.job.js';
import { StaffSelfController, StaffTeamController } from './staff-team.controller.js';
import { StaffTeamRepository } from './staff-team.repository.js';
import { StaffTeamService } from './staff-team.service.js';

/** Venue team (invites, clock in/out) and work shifts. */
@Module({
  imports: [VenueRolesModule],
  controllers: [StaffTeamController, StaffSelfController],
  providers: [StaffTeamRepository, StaffTeamService, StaffClockJob],
  exports: [StaffTeamService],
})
export class StaffTeamModule {}
