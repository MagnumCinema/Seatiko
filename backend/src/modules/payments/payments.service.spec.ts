import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PaymentProvider, ProviderCapabilities } from './domain/payment-provider.js';
import { PaymentProviders } from './payment-providers.js';
import type { PaymentRow, RefundRow } from './payments.repository.js';
import { PaymentsService } from './payments.service.js';
import { VenuePaymentProvider } from './providers/venue.provider.js';

const NOW = new Date('2026-12-04T12:00:00Z');
const AT = NOW.toISOString();

/** The payments repository in memory: enough of it for the service. */
class MemoryPayments {
  payments: PaymentRow[] = [];
  refunds: RefundRow[] = [];
  transaction = <T>(fn: (tx: unknown) => Promise<T>) => fn({});
  insertPayment = async (_db: unknown, row: Partial<PaymentRow>) => {
    const taken = this.payments.find((p) => p.idempotencyKey === row.idempotencyKey);
    if (taken) return taken;
    const full = { venueId: '', userId: '', currency: 'MDL', providerRef: '', checkoutUrl: '', failureReason: '', recordedBy: '', paidAt: null, createdAt: AT, updatedAt: AT, ...row } as PaymentRow;
    this.payments.push(full);
    return full;
  };
  paymentByKey = async (key: string) => this.payments.find((p) => p.idempotencyKey === key);
  payment = async (id: string) => this.payments.find((p) => p.id === id);
  paymentByRef = async (provider: string, ref: string) => this.payments.find((p) => p.provider === provider && p.providerRef === ref);
  paymentsOf = async (kind: string, ids: string[]) => this.payments.filter((p) => p.kind === kind && ids.includes(p.subjectId)).reverse();
  updatePayment = async (_db: unknown, id: string, patch: Partial<PaymentRow>) => void Object.assign(this.payments.find((p) => p.id === id)!, patch);
  refundsOf = async (ids: string[]) => this.refunds.filter((r) => ids.includes(r.paymentId));
  refundByKey = async (key: string) => this.refunds.find((r) => r.idempotencyKey === key);
  refund = async (id: string) => this.refunds.find((r) => r.id === id);
  refundByRef = async (paymentId: string, ref: string) => this.refunds.find((r) => r.paymentId === paymentId && r.providerRef === ref);
  insertRefund = async (_db: unknown, row: RefundRow) => {
    if (this.refunds.some((r) => r.idempotencyKey === row.idempotencyKey)) throw Object.assign(new Error('dup'), { code: '23505' });
    this.refunds.push({ providerRef: '', failureReason: '', ...row });
  };
  updateRefund = async (_db: unknown, id: string, patch: Partial<RefundRow>) => void Object.assign(this.refunds.find((r) => r.id === id)!, patch);
}

const BANK_CAPS: ProviderCapabilities = { onlinePayments: true, refunds: true, partialRefunds: true, webhooks: true };

/** A connected online provider as a bank adapter would behave. */
function fakeBank(): PaymentProvider & { refund: ReturnType<typeof vi.fn>; createPayment: ReturnType<typeof vi.fn>; parseWebhook: ReturnType<typeof vi.fn> } {
  return {
    id: 'bank',
    capabilities: BANK_CAPS,
    createPayment: vi.fn(async (input: { paymentId: string }) => ({ status: 'PENDING' as const, providerRef: `tx-${input.paymentId}`, checkoutUrl: 'https://pay.example/checkout' })),
    getStatus: vi.fn(),
    refund: vi.fn(async (input: { amount: number }) => ({ status: 'SUCCEEDED' as const, providerRef: `rf-${input.amount}` })),
    parseWebhook: vi.fn(),
  };
}

const order = { id: 'o1', venueId: 'v1', userId: 'u1', total: 300, status: 'PAID', paymentMethod: 'venue', paidAt: AT, checkNumber: 'FA-1', preparingAt: null, readyAt: null, servedAt: null, cancelledAt: null };

describe('PaymentsService (BACKEND_TASKS №6, №41, №81)', () => {
  let repo: MemoryPayments;
  let orders: { byId: ReturnType<typeof vi.fn>; lock: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn>; count: ReturnType<typeof vi.fn> };
  let audit: { record: ReturnType<typeof vi.fn> };
  const make = (online: PaymentProvider) => new PaymentsService(repo as never, new PaymentProviders(online), orders as never, audit as never, { now: () => NOW } as never);

  beforeEach(() => {
    repo = new MemoryPayments();
    orders = { byId: vi.fn(async () => ({ ...order })), lock: vi.fn(async () => ({ ...order, status: 'SERVED', paidAt: null, checkNumber: '' })), update: vi.fn(), count: vi.fn(async () => 1) };
    audit = { record: vi.fn() };
  });

  describe('with payment at the venue (the default)', () => {
    let service: PaymentsService;
    beforeEach(() => (service = make(new VenuePaymentProvider())));

    it('offers only payment at the venue', () => {
      expect(service.methods()).toEqual({ provider: 'venue', methods: ['venue'], online_payments: false, refunds: false, partial_refunds: false, deposits: false });
    });

    it('staff closing an order as paid records one venue payment, once', async () => {
      const first = await service.recordVenuePayment({} as never, order, 'staff-1', AT);
      expect(first).toMatchObject({ kind: 'order', subjectId: 'o1', amount: 300, status: 'PAID', provider: 'venue', providerRef: `venue:${first.id}`, recordedBy: 'staff-1', paidAt: AT });
      const again = await service.recordVenuePayment({} as never, order, 'staff-2', AT);
      expect(again.id).toBe(first.id);
      expect(repo.payments).toHaveLength(1);
    });

    it('the admin card reads the real payment: not refundable, because of the provider', async () => {
      await service.recordVenuePayment({} as never, order, 'staff-1', AT);
      expect(await service.orderPayment(order as never)).toMatchObject({
        status: 'PAID',
        provider: 'venue',
        amount: 300,
        currency: 'MDL',
        refundable: false,
        refundable_amount: 0,
        refunded_amount: 0,
        refund_unavailable_reason: 'provider_unavailable',
        refunds: [],
      });
    });

    it('an order without a payment row keeps the old status (unpaid)', async () => {
      expect(await service.orderPayment({ ...order, status: 'SERVED', paidAt: null } as never)).toMatchObject({ id: null, status: 'UNPAID', refundable: false, refund_unavailable_reason: 'not_refundable' });
    });

    it('refund: 409 provider_unavailable, nothing written or journaled', async () => {
      await service.recordVenuePayment({} as never, order, 'staff-1', AT);
      await expect(service.refundOrder('admin', 'o1', { reason: 'guest complaint', idempotencyKey: 'refund-key-1' })).rejects.toMatchObject({ code: 'provider_unavailable', status: 409 });
      expect(repo.refunds).toHaveLength(0);
      expect(audit.record).not.toHaveBeenCalled();
    });

    it('refund of an unknown or unpaid order', async () => {
      orders.byId.mockResolvedValueOnce(undefined);
      await expect(service.refundOrder('admin', 'nope', { reason: 'x', idempotencyKey: 'refund-key-1' })).rejects.toMatchObject({ code: 'order_not_found', status: 404 });
      await expect(service.refundOrder('admin', 'o1', { reason: 'x', idempotencyKey: 'refund-key-1' })).rejects.toMatchObject({ code: 'not_refundable', status: 409 });
    });

    it('paying in the app and booking deposits are off', async () => {
      await expect(service.startOrderPayment(order)).rejects.toMatchObject({ code: 'provider_unavailable', status: 409 });
      await expect(service.requestDeposit({ id: 'r1', venueId: 'v1', userId: 'u1' }, 200)).resolves.toBeNull();
      expect(repo.payments).toHaveLength(0);
    });

    it('webhook for the venue provider (or an unknown one) is 404', async () => {
      const req = { headers: {}, rawBody: Buffer.from('{}'), query: {} };
      await expect(service.handleWebhook('venue', req)).rejects.toMatchObject({ status: 404 });
      await expect(service.handleWebhook('maib', req)).rejects.toMatchObject({ status: 404 });
    });
  });

  describe('with an online provider connected', () => {
    let bank: ReturnType<typeof fakeBank>;
    let service: PaymentsService;
    beforeEach(() => {
      bank = fakeBank();
      service = make(bank);
    });

    /** An order paid online, as after the bank's webhook. */
    const paidOnline = async () => {
      await service.startOrderPayment(order);
      const row = repo.payments[0];
      Object.assign(row, { status: 'PAID', paidAt: AT });
      return row;
    };

    it('in-app payment: pending with the bank page, the same key never charges twice', async () => {
      const first = await service.startOrderPayment(order, 'ro');
      expect(first).toMatchObject({ kind: 'order', status: 'PENDING', amount: 300, provider: 'bank', checkout_url: 'https://pay.example/checkout' });
      const again = await service.startOrderPayment(order);
      expect(again.id).toBe(first.id);
      expect(bank.createPayment).toHaveBeenCalledTimes(1);
      expect(bank.createPayment).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: 'order:o1:online', amount: 300, currency: 'MDL', language: 'ro' }));
    });

    it('a provider error fails the payment row and answers provider_error', async () => {
      bank.createPayment.mockRejectedValueOnce(new Error('timeout'));
      await expect(service.startOrderPayment(order)).rejects.toMatchObject({ code: 'provider_error', status: 503 });
      expect(repo.payments[0]).toMatchObject({ status: 'FAILED', failureReason: 'timeout' });
    });

    it('booking deposit hook: a pending deposit when the venue asks one', async () => {
      await expect(service.requestDeposit({ id: 'r1', venueId: 'v1', userId: 'u1' }, 0)).resolves.toBeNull();
      await expect(service.requestDeposit({ id: 'r1', venueId: 'v1', userId: 'u1' }, 200)).resolves.toMatchObject({ kind: 'deposit', amount: 200, status: 'PENDING', checkout_url: expect.any(String) });
      expect(repo.payments[0]).toMatchObject({ subjectId: 'r1', idempotencyKey: 'deposit:r1' });
    });

    it('webhook: verified PAID marks the payment and the order paid; a repeat changes nothing', async () => {
      const started = await service.startOrderPayment(order);
      bank.parseWebhook.mockResolvedValue({ type: 'payment', providerRef: `tx-${started.id}`, status: 'PAID' });
      const req = { headers: {}, rawBody: Buffer.from('{}'), query: {} };
      await expect(service.handleWebhook('bank', req)).resolves.toEqual({ ok: true, result: 'applied' });
      expect(repo.payments[0]).toMatchObject({ status: 'PAID', paidAt: AT });
      expect(orders.update).toHaveBeenCalledWith({}, 'o1', expect.objectContaining({ status: 'PAID', paymentMethod: 'app', paidAt: AT, servedAt: AT, checkNumber: expect.stringMatching(/^FA-/) }));
      await expect(service.handleWebhook('bank', req)).resolves.toEqual({ ok: true, result: 'duplicate' });
      expect(orders.update).toHaveBeenCalledTimes(1);
      bank.parseWebhook.mockResolvedValue({ type: 'payment', providerRef: `tx-${started.id}`, status: 'FAILED' });
      await expect(service.handleWebhook('bank', req)).resolves.toEqual({ ok: true, result: 'ignored' });
      expect(repo.payments[0].status).toBe('PAID');
    });

    it('webhook: a forged one is rejected by the adapter, an unknown payment ignored', async () => {
      const req = { headers: {}, rawBody: Buffer.from('{}'), query: {} };
      bank.parseWebhook.mockRejectedValueOnce(Object.assign(new Error('invalid_signature'), { status: 401 }));
      await expect(service.handleWebhook('bank', req)).rejects.toMatchObject({ status: 401 });
      bank.parseWebhook.mockResolvedValueOnce({ type: 'payment', providerRef: 'tx-unknown', status: 'PAID' });
      await expect(service.handleWebhook('bank', req)).resolves.toEqual({ ok: true, result: 'ignored' });
    });

    it('refund: partial then the rest, journaled; the same key returns the same refund', async () => {
      await paidOnline();
      const part = await service.refundOrder('admin', 'o1', { amount: 100, reason: 'cold soup', idempotencyKey: 'refund-key-1' });
      expect(part.refund).toMatchObject({ amount: 100, status: 'SUCCEEDED', reason: 'cold soup' });
      expect(repo.payments[0].status).toBe('PARTIALLY_REFUNDED');
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ actorId: 'admin', action: 'payment.refunded', target: { type: 'order', id: 'o1' }, note: 'cold soup', after: expect.objectContaining({ amount: 100, payment_status: 'PARTIALLY_REFUNDED' }) }),
        {},
      );
      const replay = await service.refundOrder('admin', 'o1', { amount: 100, reason: 'cold soup', idempotencyKey: 'refund-key-1' });
      expect(replay.refund.id).toBe(part.refund.id);
      expect(bank.refund).toHaveBeenCalledTimes(1);
      const rest = await service.refundOrder('admin', 'o1', { reason: 'closing', idempotencyKey: 'refund-key-2' });
      expect(rest.refund.amount).toBe(200);
      expect(rest.payment).toMatchObject({ status: 'REFUNDED', refunded_amount: 300, refundable: false });
      await expect(service.refundOrder('admin', 'o1', { reason: 'again', idempotencyKey: 'refund-key-3' })).rejects.toMatchObject({ code: 'not_refundable' });
    });

    it('refund: more than was paid is 400; the bank refusing is journaled as failed and 503', async () => {
      await paidOnline();
      await expect(service.refundOrder('admin', 'o1', { amount: 301, reason: 'x', idempotencyKey: 'refund-key-1' })).rejects.toMatchObject({ code: 'invalid_amount', status: 400 });
      bank.refund.mockRejectedValueOnce(new Error('bank down'));
      await expect(service.refundOrder('admin', 'o1', { reason: 'x', idempotencyKey: 'refund-key-2' })).rejects.toMatchObject({ code: 'provider_error', status: 503 });
      expect(repo.refunds[0]).toMatchObject({ status: 'FAILED', failureReason: 'bank down' });
      expect(repo.payments[0].status).toBe('PAID');
      expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'payment.refund_failed' }), {});
    });

    it('a refund key used for another order is a conflict', async () => {
      await paidOnline();
      await service.refundOrder('admin', 'o1', { amount: 50, reason: 'x', idempotencyKey: 'refund-key-1' });
      await expect(service.refundOrder('admin', 'o2', { reason: 'x', idempotencyKey: 'refund-key-1' })).rejects.toMatchObject({ code: 'idempotency_key_reused' });
    });

    it('a cash payment stays non-refundable even with a bank connected', async () => {
      await service.recordVenuePayment({} as never, order, 'staff-1', AT);
      await expect(service.refundOrder('admin', 'o1', { reason: 'x', idempotencyKey: 'refund-key-1' })).rejects.toMatchObject({ code: 'provider_unavailable' });
    });
  });
});
