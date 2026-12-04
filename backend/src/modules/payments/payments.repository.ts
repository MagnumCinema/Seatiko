import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import { paymentRefunds, payments } from '../../database/schema/index.js';

export type PaymentRow = typeof payments.$inferSelect;
export type RefundRow = typeof paymentRefunds.$inferSelect;
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
export type Db = Pick<Database, 'select' | 'insert' | 'update' | 'delete' | 'execute'>;

/** Payments and refunds (BACKEND_TASKS №6, №81). */
@Injectable()
export class PaymentsRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  /** Inserts unless the idempotency key is taken; either way returns the row holding that key. */
  async insertPayment(db: Db, row: typeof payments.$inferInsert): Promise<PaymentRow> {
    await db.insert(payments).values(row).onConflictDoNothing({ target: payments.idempotencyKey });
    return (await this.paymentByKey(row.idempotencyKey, db))!;
  }

  async paymentByKey(key: string, db: Db = this.db): Promise<PaymentRow | undefined> {
    const [row] = await db.select().from(payments).where(eq(payments.idempotencyKey, key));
    return row;
  }

  async payment(id: string, lock = false, db: Db = this.db): Promise<PaymentRow | undefined> {
    const q = db.select().from(payments).where(eq(payments.id, id));
    const [row] = lock ? await q.for('update') : await q;
    return row;
  }

  async paymentByRef(provider: string, ref: string, lock = false, db: Db = this.db): Promise<PaymentRow | undefined> {
    const q = db
      .select()
      .from(payments)
      .where(and(eq(payments.provider, provider), eq(payments.providerRef, ref)));
    const [row] = lock ? await q.for('update') : await q;
    return row;
  }

  /** Payments of orders or bookings, newest first. */
  paymentsOf(kind: string, subjectIds: string[], db: Db = this.db): Promise<PaymentRow[]> {
    if (!subjectIds.length) return Promise.resolve([]);
    return db
      .select()
      .from(payments)
      .where(and(eq(payments.kind, kind), inArray(payments.subjectId, subjectIds)))
      .orderBy(desc(payments.createdAt));
  }

  async updatePayment(db: Db, id: string, patch: Partial<typeof payments.$inferInsert>): Promise<void> {
    await db.update(payments).set(patch).where(eq(payments.id, id));
  }

  refundsOf(paymentIds: string[], db: Db = this.db): Promise<RefundRow[]> {
    if (!paymentIds.length) return Promise.resolve([]);
    return db.select().from(paymentRefunds).where(inArray(paymentRefunds.paymentId, paymentIds)).orderBy(asc(paymentRefunds.createdAt));
  }

  async refundByKey(key: string, db: Db = this.db): Promise<RefundRow | undefined> {
    const [row] = await db.select().from(paymentRefunds).where(eq(paymentRefunds.idempotencyKey, key));
    return row;
  }

  async refund(id: string, db: Db = this.db): Promise<RefundRow | undefined> {
    const [row] = await db.select().from(paymentRefunds).where(eq(paymentRefunds.id, id));
    return row;
  }

  async refundByRef(paymentId: string, ref: string, db: Db = this.db): Promise<RefundRow | undefined> {
    const [row] = await db
      .select()
      .from(paymentRefunds)
      .where(and(eq(paymentRefunds.paymentId, paymentId), eq(paymentRefunds.providerRef, ref)))
      .for('update');
    return row;
  }

  async insertRefund(db: Db, row: typeof paymentRefunds.$inferInsert): Promise<void> {
    await db.insert(paymentRefunds).values(row);
  }

  async updateRefund(db: Db, id: string, patch: Partial<typeof paymentRefunds.$inferInsert>): Promise<void> {
    await db.update(paymentRefunds).set(patch).where(eq(paymentRefunds.id, id));
  }
}
