import { Global, Module } from '@nestjs/common';
import { CrmController } from './crm.controller.js';
import { CrmRepository } from './crm.repository.js';
import { CrmService } from './crm.service.js';
import { CrmActionsService } from './crm-actions.service.js';
import { ApplicationsModule } from '../applications/applications.module.js';
import { ReservationsModule } from '../reservations/reservations.module.js';
import { VenueOverviewModule } from '../venue-overview/venue-overview.js';
import { PayrollModule } from '../payroll/payroll.module.js';

/** Twenty CRM synchronization (admin team only; owners use the site cabinet). */
@Global()
@Module({ imports: [VenueOverviewModule, ApplicationsModule, ReservationsModule, PayrollModule], controllers: [CrmController], providers: [CrmRepository, CrmService, CrmActionsService], exports: [CrmService] })
export class CrmModule {}
