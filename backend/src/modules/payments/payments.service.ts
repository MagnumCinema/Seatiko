import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { badRequest, conflict, DomainError, notFound, pgCode, unavailable } from '../../core/errors/domain-error.js';
import { Clock, formatDbTime } from '../../core/time/time.js';
import { stageTimes } from '../floor/domain/order-flow.js';
import { checkNumber } from '../orders/order.presenter.js';
import { type OrderRecord, OrdersRepository } from '../orders/orders.repository.js';
import { PlatformAuditService } from '../platform-audit/platform-audit.js';
import type { PaymentKind, PaymentStatus, ProviderCapabilities, RefundStatus, WebhookRequest } from './domain/payment-provider.js';
import { depositRequired, paymentTransition, planRefund, refundableAmount, refundedAmount, refundTransition, statusAfterRefunds } from './domain/payment-rules.js';
import { PaymentProviders } from './payment-providers.js';
import { type Db, type PaymentRow, PaymentsRepository, type RefundRow } from './payments.repository.js';

const NONE: ProviderCapabilities = {
  onlinePayments: false,
  refunds: false,
  partialRefunds: false,
  webhooks: false,
};
/** Payments that hold money (a refund returns part of it). */
const HOLDING: PaymentStatus[] = ['PAID', 'PARTIALLY_REFUNDED'];

export type RefundRequest = {
  amount?: number;
  reason: string;
  idempotencyKey: string;
};
type OrderLike = Pick<OrderRecord, 'id' | 'venueId' | 'userId' | 'total'>;

export function presentRefund(r: RefundRow) {
  return {
    id: r.id,
    payment_id: r.paymentId,
    amount: r.amount,
    status: r.status,
    reason: r.reason,
    ...(r.failureReason ? { failure_reason: r.failureReason } : {}),
    created_at: formatDbTime(r.createdAt),
  };
}

/**
 * Payments of orders and booking deposits through the configured provider (BACKEND_TASKS №6, №41, №81,
 * docs/PAYMENTS.md). Domain code calls this service; only the adapters know a provider's API.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly repo: PaymentsRepository,
    private readonly providers: PaymentProviders,
    private readonly orders: OrdersRepository,
    private readonly audit: PlatformAuditService,
    private readonly clock: Clock,
  ) {}

  /** What guests and owners can use now (GET /api/v1/payments/methods). */
  methods() {
    const caps = this.providers.capabilities;
    return {
      provider: this.providers.online.id,
      methods: caps.onlinePayments ? ['venue', 'online'] : ['venue'],
      online_payments: caps.onlinePayments,
      refunds: caps.refunds,
      partial_refunds: caps.partialRefunds,
      deposits: caps.onlinePayments,
    };
  }

  get capabilities(): ProviderCapabilities {
    return this.providers.capabilities;
  }

  /**
   * Staff closed the order as paid at the venue: the venue provider records the payment, in the
   * caller's transaction. An order already paid online keeps that payment.
   */
  async recordVenuePayment(db: Db, order: OrderLike, actorId: string, at: string): Promise<PaymentRow> {
    const held = (await this.repo.paymentsOf('order', [order.id], db)).find((p) => HOLDING.includes(p.status as PaymentStatus));
    if (held) return held;
    const id = randomUUID();
    const idempotencyKey = `order:${order.id}:venue`;
    const venue = this.providers.venue;
    const result = await venue.createPayment({
      paymentId: id,
      kind: 'order',
      subjectId: order.id,
      amount: order.total,
      currency: 'MDL',
      idempotencyKey,
      description: `Order ${order.id}`,
    });
    return this.repo.insertPayment(db, {
      id,
      kind: 'order',
      subjectId: order.id,
      venueId: order.venueId,
      userId: order.userId,
      amount: order.total,
      currency: 'MDL',
      status: result.status,
      provider: venue.id,
      providerRef: result.providerRef,
      idempotencyKey,
      recordedBy: actorId,
      paidAt: result.status === 'PAID' ? at : null,
      createdAt: at,
      updatedAt: at,
    });
  }

  /** The guest pays an order in the app: 409 provider_unavailable until an online provider is connected. */
  async startOrderPayment(order: OrderLike, language?: 'ru' | 'en' | 'ro') {
    if (!this.capabilities.onlinePayments) throw conflict('provider_unavailable');
    return this.startOnline('order', order.id, order, order.total, `order:${order.id}:online`, language);
  }

  /**
   * The booking deposit hook (BACKEND_TASKS №41): null when the venue asks none or the provider cannot
   * charge online (payment at the venue), else the pending deposit with the page where the guest pays.
   */
  async requestDeposit(booking: { id: string; venueId: string; userId: string }, depositAmount: number) {
    if (!depositRequired(depositAmount, this.capabilities)) return null;
    return this.startOnline('deposit', booking.id, booking, depositAmount, `deposit:${booking.id}`);
  }

  /** Creates (once per key) a pending online payment and asks the provider for its payment page. */
  private async startOnline(
    kind: PaymentKind,
    subjectId: string,
    owner: { venueId: string; userId: string },
    amount: number,
    idempotencyKey: string,
    language?: 'ru' | 'en' | 'ro',
  ) {
    const provider = this.providers.online;
    const at = this.clock.now().toISOString();
    const id = randomUUID();
    let row = await this.repo.transaction((tx) =>
      this.repo.insertPayment(tx, {
        id,
        kind,
        subjectId,
        venueId: owner.venueId,
        userId: owner.userId,
        amount,
        currency: 'MDL',
        status: 'PENDING',
        provider: provider.id,
        idempotencyKey,
        createdAt: at,
        updatedAt: at,
      }),
    );
    // A retry of the same payment: hand back the page already opened.
    if (row.id !== id && (row.checkoutUrl || row.status !== 'PENDING')) return this.presentPayment(row);
    try {
      const result = await provider.createPayment({
        paymentId: row.id,
        kind,
        subjectId,
        amount,
        currency: 'MDL',
        idempotencyKey,
        description: `${kind} ${subjectId}`,
        language,
      });
      await this.repo.transaction((tx) =>
        this.repo.updatePayment(tx, row.id, {
          providerRef: result.providerRef,
          checkoutUrl: result.checkoutUrl ?? '',
          status: result.status,
          updatedAt: this.clock.now().toISOString(),
        }),
      );
    } catch (error) {
      await this.repo.transaction((tx) =>
        this.repo.updatePayment(tx, row.id, {
          status: 'FAILED',
          failureReason: errorCode(error),
          updatedAt: this.clock.now().toISOString(),
        }),
      );
      throw error instanceof DomainError ? error : unavailable('provider_error');
    }
    row = (await this.repo.payment(row.id))!;
    return this.presentPayment(row);
  }

  presentPayment(p: PaymentRow) {
    return {
      id: p.id,
      kind: p.kind,
      status: p.status,
      amount: p.amount,
      currency: p.currency,
      provider: p.provider,
      ...(p.checkoutUrl ? { checkout_url: p.checkoutUrl } : {}),
    };
  }

  /** The payment block of the admin order card (BACKEND_TASKS №81), from the payments table. */
  async orderPayment(order: Pick<OrderRecord, 'id' | 'status' | 'total' | 'paymentMethod' | 'paidAt' | 'checkNumber'>) {
    const list = await this.repo.paymentsOf('order', [order.id]);
    const p = list.find((x) => HOLDING.includes(x.status as PaymentStatus) || x.status === 'REFUNDED') ?? list[0];
    const refunds = p ? await this.repo.refundsOf([p.id]) : [];
    const caps = (p && this.providers.get(p.provider)?.capabilities) || NONE;
    const left = p ? refundableAmount({ amount: p.amount, status: p.status as PaymentStatus }, refunds as Array<RefundRow & { status: RefundStatus }>) : 0;
    const legacy = order.status === 'PAID' ? 'PAID' : order.status === 'CANCELLED' ? 'CANCELLED' : 'UNPAID';
    return {
      id: p?.id ?? null,
      status: p?.status ?? legacy,
      method: order.paymentMethod || null,
      provider: p?.provider ?? null,
      paid_at: p?.paidAt ? formatDbTime(p.paidAt) : order.paidAt ? formatDbTime(order.paidAt) : null,
      check_number: order.checkNumber || null,
      amount: p?.amount ?? order.total,
      currency: p?.currency ?? 'MDL',
      refunded_amount: refundedAmount(refunds as Array<RefundRow & { status: RefundStatus }>),
      refundable_amount: caps.refunds ? left : 0,
      refundable: caps.refunds && left > 0,
      partial_refunds: caps.partialRefunds,
      // Why the refund button is off: the money was taken at the venue / by a provider that cannot return it.
      refund_unavailable_reason: left > 0 && !caps.refunds ? 'provider_unavailable' : left > 0 ? null : 'not_refundable',
      refunds: refunds.map(presentRefund),
    };
  }

  /**
   * Admin refund of an order, full (no amount) or partial (BACKEND_TASKS №81). The same idempotency key
   * returns the same refund. 409 provider_unavailable when the payment's provider cannot return money
   * (payment at the venue); every refund sent to a provider is in the platform journal.
   */
  async refundOrder(actorId: string, orderId: string, req: RefundRequest) {
    const order = await this.orders.byId(orderId);
    if (!order) throw notFound('order_not_found');
    const known = await this.repo.refundByKey(req.idempotencyKey);
    if (known) {
      const p = await this.repo.payment(known.paymentId);
      if (p?.subjectId !== orderId || p.kind !== 'order') throw conflict('idempotency_key_reused');
      return {
        refund: presentRefund(known),
        payment: await this.orderPayment(order),
      };
    }
    const paid = (await this.repo.paymentsOf('order', [orderId])).find((p) => HOLDING.includes(p.status as PaymentStatus));
    if (!paid) throw conflict('not_refundable');
    const provider = this.providers.get(paid.provider);
    const now = () => this.clock.now().toISOString();
    const refundId = randomUUID();
    const amount = await this.repo
      .transaction(async (tx) => {
        const p = (await this.repo.payment(paid.id, true, tx))!;
        const refunds = (await this.repo.refundsOf([p.id], tx)) as Array<RefundRow & { status: RefundStatus }>;
        const plan = planRefund({ amount: p.amount, status: p.status as PaymentStatus }, refunds, req.amount, provider?.capabilities ?? NONE);
        if (!plan.ok) throw plan.code === 'invalid_amount' ? badRequest('invalid_amount') : conflict(plan.code);
        await this.repo.insertRefund(tx, {
          id: refundId,
          paymentId: p.id,
          amount: plan.amount,
          status: 'PENDING',
          reason: req.reason,
          idempotencyKey: req.idempotencyKey,
          actorUserId: actorId,
          createdAt: now(),
          updatedAt: now(),
        });
        return plan.amount;
      })
      // The same key sent twice at once: the other request is already returning the money.
      .catch((error: unknown) => {
        throw pgCode(error) === '23505' ? conflict('refund_in_progress') : error;
      });
    let status: RefundStatus = 'FAILED';
    let providerRef = '';
    let failureReason = '';
    try {
      const result = await provider!.refund({
        providerRef: paid.providerRef,
        amount,
        currency: 'MDL',
        idempotencyKey: req.idempotencyKey,
        reason: req.reason,
      });
      ({ status, providerRef } = result);
      failureReason = result.failureReason ?? '';
    } catch (error) {
      failureReason = errorCode(error);
      this.logger.warn(`refund ${refundId} of payment ${paid.id} failed: ${failureReason}`);
    }
    await this.repo.transaction(async (tx) => {
      const p = (await this.repo.payment(paid.id, true, tx))!;
      await this.repo.updateRefund(tx, refundId, {
        status,
        providerRef,
        failureReason,
        updatedAt: now(),
      });
      const refunds = (await this.repo.refundsOf([p.id], tx)) as Array<RefundRow & { status: RefundStatus }>;
      const next = statusAfterRefunds({ amount: p.amount, status: p.status as PaymentStatus }, refunds);
      if (next !== p.status)
        await this.repo.updatePayment(tx, p.id, {
          status: next,
          updatedAt: now(),
        });
      await this.audit.record(
        {
          actorId,
          action: status === 'FAILED' ? 'payment.refund_failed' : 'payment.refunded',
          target: { type: 'order', id: orderId },
          before: { payment_status: p.status },
          after: {
            payment_status: next,
            refund_id: refundId,
            amount,
            refund_status: status,
            provider: paid.provider,
          },
          note: req.reason,
        },
        tx,
      );
    });
    if (status === 'FAILED') throw unavailable('provider_error');
    const refund = (await this.repo.refund(refundId))!;
    return {
      refund: presentRefund(refund),
      payment: await this.orderPayment((await this.orders.byId(orderId))!),
    };
  }

  /**
   * A provider's callback (POST /api/v1/payments/webhook/:provider): verified by the adapter, applied
   * once. A provider without webhooks (venue) or an unknown one is 404. Repeats and out-of-order events
   * change nothing and still answer 200, so the provider stops retrying.
   */
  async handleWebhook(providerId: string, req: WebhookRequest): Promise<{ ok: true; result: 'applied' | 'duplicate' | 'ignored' }> {
    const provider = this.providers.get(providerId.toLowerCase());
    if (!provider?.capabilities.webhooks) throw notFound('not_found');
    const event = await provider.parseWebhook(req);
    return this.repo.transaction(async (tx) => {
      const p = await this.repo.paymentByRef(provider.id, event.providerRef, true, tx);
      if (!p) return { ok: true, result: 'ignored' } as const;
      const at = this.clock.now().toISOString();
      if (event.type === 'payment') {
        const move = paymentTransition(p.status as PaymentStatus, event.status);
        if (move !== 'apply')
          return {
            ok: true,
            result: move === 'same' ? 'duplicate' : 'ignored',
          } as const;
        await this.repo.updatePayment(tx, p.id, {
          status: event.status,
          failureReason: event.failureReason ?? '',
          updatedAt: at,
          ...(event.status === 'PAID' ? { paidAt: at } : {}),
        });
        if (event.status === 'PAID' && p.kind === 'order') await this.markOrderPaid(tx, p.subjectId, at);
        return { ok: true, result: 'applied' } as const;
      }
      const r = await this.repo.refundByRef(p.id, event.refundRef, tx);
      if (!r) return { ok: true, result: 'ignored' } as const;
      const move = refundTransition(r.status as RefundStatus, event.status);
      if (move !== 'apply')
        return {
          ok: true,
          result: move === 'same' ? 'duplicate' : 'ignored',
        } as const;
      await this.repo.updateRefund(tx, r.id, {
        status: event.status,
        failureReason: event.failureReason ?? '',
        updatedAt: at,
      });
      const refunds = (await this.repo.refundsOf([p.id], tx)) as Array<RefundRow & { status: RefundStatus }>;
      const next = statusAfterRefunds({ amount: p.amount, status: p.status as PaymentStatus }, refunds);
      if (next !== p.status)
        await this.repo.updatePayment(tx, p.id, {
          status: next,
          updatedAt: at,
        });
      return { ok: true, result: 'applied' } as const;
    });
  }

  /** An online payment of an order went through: the order is paid, as staff closing it would do. */
  private async markOrderPaid(tx: Db, orderId: string, at: string) {
    const o = await this.orders.lock(tx, orderId);
    if (!o || o.status === 'PAID' || o.status === 'CANCELLED') return;
    const patch = {
      status: 'PAID',
      paymentMethod: 'app',
      paidAt: at,
      updatedAt: at,
      ...stageTimes(o, 'PAID', at),
    } as Parameters<OrdersRepository['update']>[2];
    if (!o.checkNumber) patch.checkNumber = checkNumber(new Date(at), (await this.orders.count(tx)) - 1);
    await this.orders.update(tx, orderId, patch);
  }
}

const errorCode = (error: unknown) => (error instanceof DomainError ? error.code : error instanceof Error ? error.message.slice(0, 200) : 'provider_error');
