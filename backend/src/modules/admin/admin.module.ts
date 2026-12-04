import { Module } from '@nestjs/common';
import { LaunchModule } from '../launch/launch.module.js';
import { ReservationsModule } from '../reservations/reservations.module.js';
import { AdminReportsRepository } from './admin-reports.repository.js';
import { AdminController } from './admin.controller.js';
import { AdminPeopleController } from './admin-people.controller.js';
import { AdminService } from './admin.service.js';

/** Admin console: reports, lists with search and pages, operational switches, support actions. */
@Module({ imports: [ReservationsModule, LaunchModule], controllers: [AdminController, AdminPeopleController], providers: [AdminReportsRepository, AdminService] })
export class AdminModule {}
