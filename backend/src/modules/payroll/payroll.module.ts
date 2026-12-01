import { Module } from '@nestjs/common';
import { VenueActivityModule } from '../venue-activity/venue-activity.js';
import { PayrollController, StaffPayController } from './payroll.controller.js';
import { PayrollRepository } from './payroll.repository.js';
import { PayrollService } from './payroll.service.js';

/** Pay and venue finance (BACKEND_TASKS №74). */
@Module({ imports: [VenueActivityModule], controllers: [PayrollController, StaffPayController], providers: [PayrollRepository, PayrollService], exports: [PayrollService] })
export class PayrollModule {}
