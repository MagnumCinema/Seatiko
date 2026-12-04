import { describe, expect, it } from 'vitest';
import type { ProviderCapabilities } from './payment-provider.js';
import { depositRequired, paymentTransition, planRefund, refundableAmount, refundTransition, statusAfterRefunds, validDepositAmount } from './payment-rules.js';

const VENUE: ProviderCapabilities = { onlinePayments: false, refunds: false, partialRefunds: false, webhooks: false };
const BANK: ProviderCapabilities = { onlinePayments: true, refunds: true, partialRefunds: true, webhooks: true };
const FULL_ONLY: ProviderCapabilities = { ...BANK, partialRefunds: false };
const paid = { amount: 300, status: 'PAID' as const };

describe('payment rules (BACKEND_TASKS №6, №41, №81)', () => {
  it('takes a deposit only when the venue asks one and the provider charges online', () => {
    expect(depositRequired(0, BANK)).toBe(false);
    expect(depositRequired(200, VENUE)).toBe(false);
    expect(depositRequired(200, BANK)).toBe(true);
  });

  it('deposit amount: whole MDL from 0 to 10 000', () => {
    expect([0, 1, 10_000].every(validDepositAmount)).toBe(true);
    expect([-1, 10_001, 1.5].some(validDepositAmount)).toBe(false);
  });

  it('a webhook moves only a pending payment; repeats are "same", late failures are ignored', () => {
    expect(paymentTransition('PENDING', 'PAID')).toBe('apply');
    expect(paymentTransition('PENDING', 'FAILED')).toBe('apply');
    expect(paymentTransition('PAID', 'PAID')).toBe('same');
    expect(paymentTransition('PAID', 'FAILED')).toBe('ignore');
    expect(paymentTransition('FAILED', 'PAID')).toBe('ignore');
    expect(paymentTransition('PENDING', 'REFUNDED')).toBe('ignore');
    expect(refundTransition('PENDING', 'SUCCEEDED')).toBe('apply');
    expect(refundTransition('SUCCEEDED', 'SUCCEEDED')).toBe('same');
    expect(refundTransition('FAILED', 'SUCCEEDED')).toBe('ignore');
  });

  it('pending refunds hold their amount; failed ones give it back', () => {
    expect(refundableAmount(paid, [])).toBe(300);
    expect(
      refundableAmount(paid, [
        { amount: 100, status: 'SUCCEEDED' },
        { amount: 50, status: 'PENDING' },
        { amount: 150, status: 'FAILED' },
      ]),
    ).toBe(150);
    expect(refundableAmount({ amount: 300, status: 'PENDING' }, [])).toBe(0);
  });

  it('payment status after refunds', () => {
    expect(statusAfterRefunds(paid, [{ amount: 100, status: 'SUCCEEDED' }])).toBe('PARTIALLY_REFUNDED');
    expect(statusAfterRefunds(paid, [{ amount: 100, status: 'SUCCEEDED' }, { amount: 200, status: 'SUCCEEDED' }])).toBe('REFUNDED');
    expect(statusAfterRefunds(paid, [{ amount: 300, status: 'PENDING' }])).toBe('PAID');
  });

  it('venue provider: no refund at all, before any amount check', () => {
    expect(planRefund(paid, [], undefined, VENUE)).toEqual({ ok: false, code: 'provider_unavailable' });
    expect(planRefund(paid, [], 99_999, VENUE)).toEqual({ ok: false, code: 'provider_unavailable' });
  });

  it('full refund by default, partial within what is left', () => {
    expect(planRefund(paid, [], undefined, BANK)).toEqual({ ok: true, amount: 300 });
    expect(planRefund(paid, [{ amount: 100, status: 'SUCCEEDED' }], undefined, BANK)).toEqual({ ok: true, amount: 200 });
    expect(planRefund(paid, [], 120, BANK)).toEqual({ ok: true, amount: 120 });
    expect(planRefund(paid, [], 301, BANK)).toEqual({ ok: false, code: 'invalid_amount' });
    expect(planRefund(paid, [], 0, BANK)).toEqual({ ok: false, code: 'invalid_amount' });
    expect(planRefund(paid, [{ amount: 300, status: 'SUCCEEDED' }], undefined, BANK)).toEqual({ ok: false, code: 'not_refundable' });
    expect(planRefund(paid, [], 120, FULL_ONLY)).toEqual({ ok: false, code: 'partial_refund_unsupported' });
  });
});
