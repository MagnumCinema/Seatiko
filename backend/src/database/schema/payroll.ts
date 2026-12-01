import { doublePrecision, index, integer, jsonb, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import { ts } from './columns.js';

// Pay and venue finance (BACKEND_TASKS №74): a management calculation and an export for the
// accountant, not an official payslip — deductions, IPC21 and payments stay in the accountant's 1C.
// Money is in bani (1/100 MDL).

/**
 * How a role, or one person, is paid from a date on. A person's rule overrides their role's; the newest
 * rule whose `validFrom` is on or before a day applies to that day.
 */
export const payRules = pgTable(
  'pay_rules',
  {
    id: text().primaryKey(),
    venueId: text().notNull(),
    /** Venue role key; '' for a person's own rule. */
    roleKey: text().notNull().default(''),
    /** staff_members.id; '' for a role rule. */
    staffId: text().notNull().default(''),
    /** HOURLY | PER_SHIFT | MONTHLY | NONE */
    payType: text().notNull(),
    rate: integer().notNull().default(0),
    /** NONE | PERSONAL_SALES | SHIFT_SALES | VENUE_SALES */
    commissionBasis: text().notNull().default('NONE'),
    commissionPct: doublePrecision().notNull().default(0),
    /** Legal minimums (Labour Code): overtime ×1.5, night +0.5, holidays ×2 — may be raised, not lowered. */
    overtimeRate: doublePrecision().notNull().default(1.5),
    nightBonus: doublePrecision().notNull().default(0.5),
    holidayRate: doublePrecision().notNull().default(2),
    validFrom: text().notNull(),
    createdBy: text().notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index().on(t.venueId)],
);

/** Bonus, bonus reduction, advance, legal deduction or other line. There is no "fine" (art. 206). */
export const payAdjustments = pgTable(
  'pay_adjustments',
  {
    id: text().primaryKey(),
    venueId: text().notNull(),
    staffId: text().notNull(),
    day: text().notNull(),
    /** BONUS | BONUS_REDUCTION | ADVANCE | DEDUCTION_LEGAL | OTHER */
    kind: text().notNull(),
    /** Bani; positive, except OTHER which may be negative. */
    amount: integer().notNull(),
    reason: text().notNull(),
    createdBy: text().notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index().on(t.venueId, t.day)],
);

/** A pay period: DRAFT is computed live; LOCKED and EXPORTED keep the report as it was locked. */
export const payPeriods = pgTable(
  'pay_periods',
  {
    id: text().primaryKey(),
    venueId: text().notNull(),
    fromDay: text().notNull(),
    toDay: text().notNull(),
    /** DRAFT | LOCKED | EXPORTED */
    status: text().notNull().default('DRAFT'),
    snapshot: jsonb().$type<Record<string, unknown>>(),
    lockedAt: ts('locked_at'),
    lockedBy: text().notNull().default(''),
    exportedAt: ts('exported_at'),
    exportCount: integer().notNull().default(0),
    createdBy: text().notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index().on(t.venueId)],
);

/**
 * Tax rates and the minimum wage with the date they apply from, so a new year's values are data:
 * CAS_EMPLOYER, CNAM_EMPLOYEE, INCOME_TAX (shares), PERSONAL_EXEMPTION_YEAR, MIN_WAGE_MONTH,
 * MIN_WAGE_HOUR (MDL).
 */
export const taxRates = pgTable(
  'tax_rates',
  {
    code: text().notNull(),
    value: doublePrecision().notNull(),
    validFrom: text().notNull(),
    source: text().notNull().default(''),
  },
  (t) => [primaryKey({ columns: [t.code, t.validFrom] })],
);

/** A day's sales entered by hand, when the venue sells through another POS. */
export const venueDailyRevenue = pgTable(
  'venue_daily_revenue',
  {
    venueId: text().notNull(),
    day: text().notNull(),
    amount: integer().notNull(),
    note: text().notNull().default(''),
    updatedBy: text().notNull(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.venueId, t.day] })],
);
