// Skeleton of an online provider: a Moldovan bank's e-commerce gateway (MAIB e-commerce, Paynet…).
// NOT registered and NOT working: it makes no network calls and holds no keys. To connect a bank, copy
// this file to providers/<bank>.provider.ts, fill in the four methods from the bank's API docs, add it
// to PAYMENT_PROVIDERS in payment-providers.ts and set the env vars (docs/PAYMENTS.md).
import { createHmac, timingSafeEqual } from 'node:crypto';
import { unauthorized, unavailable } from '../../../core/errors/domain-error.js';
import type {
  CreatePaymentInput,
  CreatePaymentResult,
  PaymentProvider,
  PaymentStatus,
  RefundInput,
  RefundResult,
  WebhookEvent,
  WebhookRequest,
} from '../domain/payment-provider.js';

/** What a bank adapter reads from the environment; names are per bank (MAIB_*, PAYNET_*). */
export type BankProviderConfig = {
  /** Base URL of the bank's API (sandbox first). */
  apiUrl: string;
  /** Merchant / project id issued by the bank. */
  merchantId: string;
  /** Secret used to get an access token (or the client certificate for older gateways). */
  merchantSecret: string;
  /** Key the bank signs its callbacks with. */
  signatureKey: string;
  /** Public URL of POST /api/v1/payments/webhook/<id>, registered with the bank. */
  callbackUrl: string;
  /** Where the guest returns after paying (the site). */
  returnUrl: string;
};

const notImplemented = () => unavailable('provider_not_implemented');

export class BankPaymentProviderSkeleton implements PaymentProvider {
  readonly id: string = 'bank';
  /** What a card gateway of a Moldovan bank offers; confirm with the bank's contract. */
  readonly capabilities = {
    onlinePayments: true,
    refunds: true,
    partialRefunds: true,
    webhooks: true,
  };

  constructor(protected readonly config: BankProviderConfig) {}

  /**
   * Usually: get an access token (merchantId + merchantSecret), then create the payment with amount,
   * currency MDL, our paymentId as the order id, description, language, callbackUrl and return URLs;
   * answer PENDING with the bank's transaction id and the payment page URL. Send idempotencyKey where
   * the bank supports it, else rely on paymentId being unique on its side.
   */
  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    void input;
    throw notImplemented();
  }

  /** Transaction info by the bank's id, mapped to PENDING / PAID / FAILED / CANCELLED. */
  async getStatus(providerRef: string): Promise<PaymentStatus> {
    void providerRef;
    throw notImplemented();
  }

  /** Refund by the bank's transaction id; amount in MDL (convert to the bank's unit, e.g. decimal lei). */
  async refund(input: RefundInput): Promise<RefundResult> {
    void input;
    throw notImplemented();
  }

  /**
   * Verify first, then read. Banks sign the callback body (or its sorted values) with signatureKey;
   * the exact recipe is in their docs. Reject anything unsigned with 401: the payment state only
   * changes from a verified callback or from getStatus.
   */
  async parseWebhook(req: WebhookRequest): Promise<WebhookEvent> {
    const header = req.headers['x-signature'];
    const given = Array.isArray(header) ? header[0] : header;
    if (!given || !this.signatureMatches(req.rawBody, given)) throw unauthorized('invalid_signature');
    throw notImplemented();
  }

  /** Constant-time HMAC-SHA256 check; replace with the bank's own signing recipe. */
  protected signatureMatches(rawBody: Buffer, given: string): boolean {
    const expected = createHmac('sha256', this.config.signatureKey).update(rawBody).digest();
    let received: Buffer;
    try {
      received = Buffer.from(given, given.length === 64 && /^[0-9a-f]+$/i.test(given) ? 'hex' : 'base64');
    } catch {
      return false;
    }
    return received.length === expected.length && timingSafeEqual(received, expected);
  }
}
