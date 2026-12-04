import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PaymentProviders } from './payment-providers.js';
import { BankPaymentProviderSkeleton } from './providers/bank.skeleton.js';
import { VenuePaymentProvider } from './providers/venue.provider.js';

const config = { apiUrl: 'https://sandbox.example', merchantId: 'm', merchantSecret: 's', signatureKey: 'key', callbackUrl: '', returnUrl: '' };

describe('payment providers (BACKEND_TASKS №6)', () => {
  it('PAYMENTS_PROVIDER defaults to the venue: no online payments, refunds or webhooks', () => {
    const p = PaymentProviders.fromEnv('');
    expect(p.online.id).toBe('venue');
    expect(p.venue).toBe(p.online);
    expect(p.capabilities).toEqual({ onlinePayments: false, refunds: false, partialRefunds: false, webhooks: false });
    expect(PaymentProviders.fromEnv(' VENUE ').online.id).toBe('venue');
  });

  it('an unknown provider stops the start', () => {
    expect(() => PaymentProviders.fromEnv('maib')).toThrow(/PAYMENTS_PROVIDER=maib has no adapter; known: venue/);
  });

  it('an online provider keeps a venue one for payments taken at the venue', () => {
    const bank = new BankPaymentProviderSkeleton(config);
    const p = new PaymentProviders(bank);
    expect(p.get('bank')).toBe(bank);
    expect(p.get('venue')?.id).toBe('venue');
    expect(p.get('paynet')).toBeUndefined();
  });

  it('venue provider records a paid payment and refuses refunds with provider_unavailable', async () => {
    const venue = new VenuePaymentProvider();
    await expect(venue.createPayment({ paymentId: 'p1', kind: 'order', subjectId: 'o1', amount: 10, currency: 'MDL', idempotencyKey: 'k', description: '' })).resolves.toEqual({
      status: 'PAID',
      providerRef: 'venue:p1',
    });
    await expect(venue.refund()).rejects.toMatchObject({ code: 'provider_unavailable', status: 409 });
    await expect(venue.parseWebhook()).rejects.toMatchObject({ status: 404 });
  });

  it('bank skeleton makes no calls: unsigned webhooks 401, the rest not implemented', async () => {
    const bank = new BankPaymentProviderSkeleton(config);
    const rawBody = Buffer.from('{"payId":"x"}');
    await expect(bank.parseWebhook({ headers: {}, rawBody, query: {} })).rejects.toMatchObject({ code: 'invalid_signature', status: 401 });
    await expect(bank.parseWebhook({ headers: { 'x-signature': 'bad' }, rawBody, query: {} })).rejects.toMatchObject({ code: 'invalid_signature' });
    const signed = createHmac('sha256', 'key').update(rawBody).digest('hex');
    await expect(bank.parseWebhook({ headers: { 'x-signature': signed }, rawBody, query: {} })).rejects.toMatchObject({ code: 'provider_not_implemented' });
    await expect(bank.createPayment({ paymentId: 'p', kind: 'order', subjectId: 'o', amount: 1, currency: 'MDL', idempotencyKey: 'k', description: '' })).rejects.toMatchObject({
      code: 'provider_not_implemented',
    });
  });
});
