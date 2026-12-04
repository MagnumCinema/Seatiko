import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { createObserveModule } from '@nestjs/observe';
import { SentryModule } from '@sentry/nestjs/setup';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ConfigModule } from './config/config.module.js';
import { AuthCoreModule } from './core/auth/auth-core.module.js';
import { HttpErrorFilter } from './core/http/http-error.filter.js';
import { TimeModule } from './core/time/time.module.js';
import { DatabaseModule } from './database/database.module.js';
import { AccountsModule } from './modules/accounts/accounts.module.js';
import { AdminModule } from './modules/admin/admin.module.js';
import { ApplicationsModule } from './modules/applications/applications.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { CrmChangeInterceptor } from './modules/crm/crm-change.interceptor.js';
import { CrmModule } from './modules/crm/crm.module.js';
import { DiscoverModule } from './modules/discover/discover.module.js';
import { DocsModule } from './modules/docs/docs.module.js';
import { MapModule } from './modules/map/map.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { OwnershipModule } from './modules/ownership/ownership.module.js';
import { OrdersModule } from './modules/orders/orders.module.js';
import { PaymentsModule } from './modules/payments/payments.module.js';
import { ReservationsModule } from './modules/reservations/reservations.module.js';
import { FloorModule } from './modules/floor/floor.module.js';
import { StaffLiveModule } from './modules/staff-live/staff-live.module.js';
import { StaffTeamModule } from './modules/staff-team/staff-team.module.js';
import { VenueRolesModule } from './modules/venue-roles/venue-roles.module.js';
import { VenueAdminModule } from './modules/venue-admin/venue-admin.module.js';
import { MenuModule } from './modules/menu/menu.module.js';
import { VenueOverviewModule } from './modules/venue-overview/venue-overview.js';
import { WaitlistModule } from './modules/waitlist/waitlist.module.js';
import { SupportModule } from './modules/support/support.module.js';
import { PayrollModule } from './modules/payroll/payroll.module.js';
import { VenueAccessModule } from './modules/venue-access/venue-access.service.js';
import { TableStateModule } from './modules/table-state/table-state.repository.js';
import { VenueActivityModule } from './modules/venue-activity/venue-activity.js';
import { HealthModule } from './modules/health/health.module.js';
import { GroqProxyModule } from './integrations/groq/groq-proxy.module.js';
import { MessagingModule } from './integrations/messaging/messaging.module.js';
import { PlatformAuditModule } from './modules/platform-audit/platform-audit.js';
import { PublicModule } from './modules/public/public.module.js';
import { ReviewsModule } from './modules/reviews/reviews.module.js';
import { LaunchModule } from './modules/launch/launch.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

/** Root module: wires infrastructure and domain modules, holds no logic itself. */
@Module({
  imports: [
    // Sentry tracing of routes; errors are reported by HttpErrorFilter. Inert while SENTRY_DSN is empty.
    SentryModule.forRoot(),
    // NestJS Observe telemetry: sends nothing until OBSERVE_APP_KEY is set.
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'seatiko-api',
    }),
    ConfigModule,
    ScheduleModule.forRoot(),
    EventEmitterModule.forRoot(),
    // Per-route limits (@Throttle) as in the Go API; the default is effectively unlimited.
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 100_000 }]),
    TimeModule,
    DatabaseModule,
    AuthCoreModule,
    HealthModule,
    DocsModule,
    MessagingModule,
    PlatformAuditModule,
    PublicModule,
    ReviewsModule,
    LaunchModule,
    NotificationsModule,
    VenueAccessModule,
    TableStateModule,
    VenueActivityModule,
    OrdersModule,
    PaymentsModule,
    AccountsModule,
    CatalogModule,
    MapModule,
    ReservationsModule,
    WaitlistModule,
    SupportModule,
    PayrollModule,
    FloorModule,
    ApplicationsModule,
    VenueAdminModule,
    MenuModule,
    VenueOverviewModule,
    StaffTeamModule,
    StaffLiveModule,
    VenueRolesModule,
    OwnershipModule,
    AdminModule,
    DiscoverModule,
    CrmModule,
    GroqProxyModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: HttpErrorFilter },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_INTERCEPTOR, useClass: CrmChangeInterceptor },
  ],
})
export class AppModule {}
