import { Module } from '@nestjs/common';
import { ReservationsModule } from '../reservations/reservations.module.js';
import { AdminReportsRepository } from './admin-reports.repository.js';
import { AdminController } from './admin.controller.js';
import { AdminService } from './admin.service.js';

/** Admin console: reports, lists with search and pages, operational switches, support actions. */
@Module({ imports: [ReservationsModule], controllers: [AdminController], providers: [AdminReportsRepository, AdminService] })
export class AdminModule {}
