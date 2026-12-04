// The payment provider port (BACKEND_TASKS №6, docs/PAYMENTS.md). Domain code talks to this
// interface only; each provider (venue, a Moldovan bank's e-commerce gateway…) is one adapter.

export const PAYMENT_KINDS = ['order', 'deposit'] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];

export const PAYMENT_STATUSES = ['PENDING', 'PAID', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED', 'CANCELLED'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export type RefundStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED';

/** What a provider can do; the API and the UI read these instead of the provider's name. */
export type ProviderCapabilities = {
  /** Charges a card online (hosted payment page, Apple / Google Pay). Booking deposits need it. */
  onlinePayments: boolean;
  /** Returns money to the card. */
  refunds: boolean;
  /** Returns part of a payment, more than once. */
  partialRefunds: boolean;
  /** Tells the API about payment changes (callback / IPN). */
  webhooks: boolean;
};

export type CreatePaymentInput = {
  /** Our payment id, also sent as the merchant order id. */
  paymentId: string;
  kind: PaymentKind;
  subjectId: string;
  /** Whole MDL. */
  amount: number;
  currency: 'MDL';
  /** The same key twice must never charge twice. */
  idempotencyKey: string;
  /** Shown on the payment page / bank statement. */
  description: string;
  /** Where the bank sends the guest back after paying (online providers). */
  returnUrl?: string;
  /** The guest's language for the payment page. */
  language?: 'ru' | 'en' | 'ro';
};

export type CreatePaymentResult = {
  status: PaymentStatus;
  /** The provider's id of the transaction. */
  providerRef: string;
  /** Hosted payment page the guest is sent to (online providers). */
  checkoutUrl?: string;
};

export type RefundInput = {
  providerRef: string;
  /** Whole MDL; the full remaining amount for a full refund. */
  amount: number;
  currency: 'MDL';
  idempotencyKey: string;
  reason: string;
};

export type RefundResult = {
  status: RefundStatus;
  providerRef: string;
  failureReason?: string;
};

/** The request a webhook arrived with, untouched: signatures are computed over the raw body. */
export type WebhookRequest = {
  headers: Record<string, string | string[] | undefined>;
  rawBody: Buffer;
  query: Record<string, unknown>;
};

/** One verified change a provider reported. */
export type WebhookEvent =
  | {
      type: 'payment';
      providerRef: string;
      status: PaymentStatus;
      failureReason?: string;
    }
  | {
      type: 'refund';
      providerRef: string;
      refundRef: string;
      status: RefundStatus;
      failureReason?: string;
    };

export interface PaymentProvider {
  /** Lowercase id: PAYMENTS_PROVIDER value, `payments.provider` column, webhook path segment. */
  readonly id: string;
  readonly capabilities: ProviderCapabilities;
  /** Starts a payment. Online providers answer PENDING with a checkout URL; the webhook settles it. */
  createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult>;
  /** Asks the provider for the current state (reconciliation, a lost webhook). */
  getStatus(providerRef: string): Promise<PaymentStatus>;
  refund(input: RefundInput): Promise<RefundResult>;
  /** Verifies the signature and reads the event; throws (DomainError) when the request is not genuine. */
  parseWebhook(req: WebhookRequest): Promise<WebhookEvent>;
}
