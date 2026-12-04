import { conflict, notFound } from '../../../core/errors/domain-error.js';
import type { CreatePaymentInput, CreatePaymentResult, PaymentProvider, PaymentStatus, RefundResult } from '../domain/payment-provider.js';

/**
 * Payment at the venue (cash or the venue's own card terminal). Nothing is charged online: a payment
 * is recorded when staff close the order as paid, so it is PAID at once. Money cannot be returned
 * through Seatiko (the venue refunds at the till), and there are no webhooks.
 */
export class VenuePaymentProvider implements PaymentProvider {
  readonly id = 'venue';
  readonly capabilities = {
    onlinePayments: false,
    refunds: false,
    partialRefunds: false,
    webhooks: false,
  };

  /** Records money staff already took at the venue. */
  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    return { status: 'PAID', providerRef: `venue:${input.paymentId}` };
  }

  /** The venue has no remote state: what staff recorded is the state. */
  async getStatus(): Promise<PaymentStatus> {
    throw conflict('provider_unavailable');
  }

  async refund(): Promise<RefundResult> {
    throw conflict('provider_unavailable');
  }

  async parseWebhook(): Promise<never> {
    throw notFound('not_found');
  }
}
