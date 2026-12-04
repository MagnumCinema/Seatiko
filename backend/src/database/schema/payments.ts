import { index, integer, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { ts } from './columns.js';

/**
 * Money taken for an order or a booking deposit (BACKEND_TASKS №6, docs/PAYMENTS.md). One row per
 * attempt; `provider` names the adapter that holds it (`venue` = taken by staff at the venue).
 */
export const payments = pgTable(
  'payments',
  {
    id: text().primaryKey(),
    /** order | deposit */
    kind: text().notNull(),
    /** The order id (kind order) or the reservation id (kind deposit). */
    subjectId: text().notNull(),
    venueId: text().notNull().default(''),
    userId: text().notNull().default(''),
    /** Whole MDL, as orders.total. */
    amount: integer().notNull(),
    currency: text().notNull().default('MDL'),
    /** PENDING | PAID | FAILED | REFUNDED | PARTIALLY_REFUNDED | CANCELLED */
    status: text().notNull(),
    provider: text().notNull(),
    /** The provider's id of the payment (transaction id); '' until it answers. */
    providerRef: text().notNull().default(''),
    /** Sent to the provider so a retried create never charges twice. */
    idempotencyKey: text().notNull(),
    /** Where the guest pays (hosted payment page), for online providers. */
    checkoutUrl: text().notNull().default(''),
    failureReason: text().notNull().default(''),
    /** Staff account that recorded a payment taken at the venue. */
    recordedBy: text().notNull().default(''),
    paidAt: ts('paid_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex().on(t.idempotencyKey), index().on(t.kind, t.subjectId), index().on(t.provider, t.providerRef)],
);

/** Refunds of a payment, full or partial, with who asked and why (BACKEND_TASKS №81). */
export const paymentRefunds = pgTable(
  'payment_refunds',
  {
    id: text().primaryKey(),
    paymentId: text()
      .notNull()
      .references(() => payments.id, { onDelete: 'cascade' }),
    amount: integer().notNull(),
    /** PENDING | SUCCEEDED | FAILED */
    status: text().notNull(),
    reason: text().notNull().default(''),
    idempotencyKey: text().notNull(),
    providerRef: text().notNull().default(''),
    failureReason: text().notNull().default(''),
    actorUserId: text().notNull().default(''),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex().on(t.idempotencyKey), index().on(t.paymentId)],
);
