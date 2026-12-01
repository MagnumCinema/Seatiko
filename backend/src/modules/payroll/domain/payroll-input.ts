// What the cabinet sends for pay (BACKEND_TASKS №74); money in MDL, stored in bani.
import { z } from 'zod';
import { ADJUSTMENT_KINDS, COMMISSION_BASES, LEGAL_MINIMUM, PAY_TYPES } from './payroll-calc.js';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'invalid_date');
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'invalid_time');
const money = z.number('invalid_amount').finite('invalid_amount');

export const ruleBody = z
  .object({
    role: z.string().trim().min(1).max(80).optional(),
    staff_id: z.string().trim().min(1).max(200).optional(),
    pay_type: z.enum(PAY_TYPES, 'invalid_pay_type'),
    rate_mdl: money.min(0, 'invalid_amount').max(1_000_000, 'invalid_amount'),
    commission_basis: z.enum(COMMISSION_BASES, 'invalid_commission').default('NONE'),
    commission_pct: z.number().min(0, 'invalid_commission').max(100, 'invalid_commission').default(0),
    // The Labour Code sets minimums; a venue may pay more, never less.
    overtime_rate: z.number().min(LEGAL_MINIMUM.overtimeRate, 'below_legal_minimum').max(5).default(LEGAL_MINIMUM.overtimeRate),
    night_bonus: z.number().min(LEGAL_MINIMUM.nightBonus, 'below_legal_minimum').max(5).default(LEGAL_MINIMUM.nightBonus),
    holiday_rate: z.number().min(LEGAL_MINIMUM.holidayRate, 'below_legal_minimum').max(5).default(LEGAL_MINIMUM.holidayRate),
    valid_from: day.optional(),
  })
  .refine((b) => Boolean(b.role) !== Boolean(b.staff_id), { message: 'role_or_staff_required' });

export const adjustmentBody = z
  .object({
    staff_id: z.string().trim().min(1).max(200),
    day,
    kind: z.enum(ADJUSTMENT_KINDS, 'invalid_kind'),
    amount_mdl: money.min(-1_000_000, 'invalid_amount').max(1_000_000, 'invalid_amount'),
    reason: z.string().trim().min(3, 'reason_required').max(300, 'reason_too_long'),
  })
  .refine((b) => b.kind === 'OTHER' || b.amount_mdl > 0, { message: 'invalid_amount' });

export const workedBody = z.object({ start: hhmm.optional(), end: hhmm.optional() });
export const revenueBody = z.object({ amount_mdl: money.min(0, 'invalid_amount').max(100_000_000, 'invalid_amount').nullable(), note: z.string().trim().max(200).optional() });

export type RuleBody = z.infer<typeof ruleBody>;
export type AdjustmentBody = z.infer<typeof adjustmentBody>;
