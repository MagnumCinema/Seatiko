import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema.js';
import { PaymentProviders } from './payment-providers.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsRepository } from './payments.repository.js';
import { PaymentsService } from './payments.service.js';

/** Payments through the provider PAYMENTS_PROVIDER names (docs/PAYMENTS.md); global so orders, bookings and the admin console use it. */
@Global()
@Module({
  controllers: [PaymentsController],
  providers: [
    PaymentsRepository,
    PaymentsService,
    {
      provide: PaymentProviders,
      useFactory: (config: ConfigService<Env, true>) => PaymentProviders.fromEnv(config.get('PAYMENTS_PROVIDER', { infer: true })),
      inject: [ConfigService],
    },
  ],
  exports: [PaymentsService],
})
export class PaymentsModule {}
