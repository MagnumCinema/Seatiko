// Payment and refund rules, free of the database and of any provider (BACKEND_TASKS №6, №41, №81).
import type { PaymentStatus, ProviderCapabilities, RefundStatus } from './payment-provider.js';

/** Largest booking deposit a venue may ask, MDL. */
export const MAX_DEPOSIT_AMOUNT = 10_000;
export const MAX_REASON_LENGTH = 500;

/** A booking deposit is taken only when the venue asks one and the provider can charge online. */
export const depositRequired = (depositAmount: number, caps: ProviderCapabilities) => depositAmount > 0 && caps.onlinePayments;

export const validDepositAmount = (v: number) => Number.isInteger(v) && v >= 0 && v <= MAX_DEPOSIT_AMOUNT;

/**
 * What a reported payment status does to the stored one: `apply` it, `same` (already there; a
 * retried webhook), or `ignore`: only PENDING moves, so a late FAILED never undoes money taken and
 * refund states come from refunds, not from payment events.
 */
export function paymentTransition(current: PaymentStatus, next: PaymentStatus): 'apply' | 'same' | 'ignore' {
  if (current === next) return 'same';
  if (next === 'REFUNDED' || next === 'PARTIALLY_REFUNDED') return 'ignore';
  return current === 'PENDING' ? 'apply' : 'ignore';
}

/** Same for a refund: PENDING settles once, a final state stays. */
export function refundTransition(current: RefundStatus, next: RefundStatus): 'apply' | 'same' | 'ignore' {
  if (current === next) return 'same';
  return current === 'PENDING' ? 'apply' : 'ignore';
}

type RefundLike = { amount: number; status: RefundStatus };

/** Money already returned or on its way back (pending refunds hold their amount). */
export const refundedAmount = (refunds: RefundLike[]) => refunds.filter((r) => r.status !== 'FAILED').reduce((n, r) => n + r.amount, 0);

/** What can still be returned of a payment. */
export function refundableAmount(payment: { amount: number; status: PaymentStatus }, refunds: RefundLike[]): number {
  if (payment.status !== 'PAID' && payment.status !== 'PARTIALLY_REFUNDED') return 0;
  return Math.max(0, payment.amount - refundedAmount(refunds));
}

/** The payment status once these refunds succeeded. */
export function statusAfterRefunds(payment: { amount: number; status: PaymentStatus }, refunds: RefundLike[]): PaymentStatus {
  const done = refunds.filter((r) => r.status === 'SUCCEEDED').reduce((n, r) => n + r.amount, 0);
  if (done <= 0) return payment.status;
  return done >= payment.amount ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
}

export type RefundPlan =
  | { ok: true; amount: number }
  | {
      ok: false;
      code: 'provider_unavailable' | 'not_refundable' | 'invalid_amount' | 'partial_refund_unsupported';
    };

/**
 * Whether a refund of `requested` MDL (undefined = all that is left) may go to the provider.
 * The provider's capability is checked first: with payment at the venue nothing can be returned online.
 */
export function planRefund(payment: { amount: number; status: PaymentStatus }, refunds: RefundLike[], requested: number | undefined, caps: ProviderCapabilities): RefundPlan {
  if (!caps.refunds) return { ok: false, code: 'provider_unavailable' };
  const left = refundableAmount(payment, refunds);
  if (left <= 0) return { ok: false, code: 'not_refundable' };
  const amount = requested ?? left;
  if (!Number.isInteger(amount) || amount < 1 || amount > left) return { ok: false, code: 'invalid_amount' };
  if (amount < payment.amount && !caps.partialRefunds) return { ok: false, code: 'partial_refund_unsupported' };
  return { ok: true, amount };
}
