import { computePayroll, type PayrollInput, ruleFor, shiftInterval } from './payroll-calc.js';
import { accrualsCsv, timesheetCsv } from './payroll-csv.js';

// BACKEND_TASKS №74. Money in bani; 2026 rates.
const rates = { cas: 0.24, minWageHour: 37.28, minWageMonth: 6300 };
const staff = [
  { id: 's-ana', name: 'Ana', role: 'waiter', userId: 'u-ana' },
  { id: 's-ion', name: 'Ion', role: 'cook', userId: 'u-ion' },
  { id: 's-maria', name: 'Maria', role: 'manager', userId: 'u-maria' },
];
const shift = (staffId: string, date: string, start: string, end: string, worked = true) => ({ staffId, date, startTime: start, endTime: end, status: 'CONFIRMED', workedStart: worked ? start : null, workedEnd: worked ? end : null });
const rule = (over: Partial<PayrollInput['rules'][number]>) => ({ roleKey: '', staffId: '', payType: 'HOURLY', rate: 0, commissionBasis: 'NONE', commissionPct: 0, validFrom: '2026-01-01', ...over });

const base = (over: Partial<PayrollInput> = {}): PayrollInput => ({
  from: '2026-11-01',
  to: '2026-11-30',
  today: '2026-12-01',
  staff,
  shifts: [],
  rules: [],
  sales: [],
  manualRevenue: 0,
  adjustments: [],
  rates,
  guests: 0,
  ...over,
});

describe('payroll (№74)', () => {
  it('picks the person’s own rule over the role’s, by the date it starts', () => {
    const rules = [rule({ roleKey: 'waiter', rate: 5000 }), rule({ roleKey: 'waiter', rate: 6000, validFrom: '2026-11-15' }), rule({ staffId: 's-ion', rate: 9000 })];
    expect(ruleFor(rules, staff[0], '2026-11-10')?.rate).toBe(5000);
    expect(ruleFor(rules, staff[0], '2026-11-15')?.rate).toBe(6000);
    expect(ruleFor(rules, { id: 's-ion', role: 'waiter' }, '2026-11-10')?.rate).toBe(9000);
    expect(ruleFor(rules, staff[2], '2026-11-10')).toBeUndefined();
  });

  it('pays hourly and per-shift work, a monthly rate by the share of the month, and the employer CAS', () => {
    const r = computePayroll(
      base({
        rules: [rule({ roleKey: 'waiter', rate: 5000 }), rule({ roleKey: 'cook', payType: 'PER_SHIFT', rate: 60000 }), rule({ roleKey: 'manager', payType: 'MONTHLY', rate: 1500000 })],
        shifts: [shift('s-ana', '2026-11-02', '10:00', '18:00'), shift('s-ana', '2026-11-03', '20:00', '02:00'), shift('s-ion', '2026-11-02', '09:00', '17:00')],
        from: '2026-11-16',
        to: '2026-12-15',
      }),
    );
    const ana = r.lines.find((l) => l.name === 'Ana');
    // Ana's shifts are before the period: nothing to pay her in it.
    expect(ana).toMatchObject({ hours: 0, gross: 0 });
    const maria = r.lines.find((l) => l.name === 'Maria')!;
    // 15 of 30 November days + 15 of 31 December days of 15 000 MDL.
    expect(maria.base).toBe(Math.round(1500000 * (15 / 30) + 1500000 * (15 / 31)));
    expect(maria.cas_employer).toBe(Math.round(maria.gross * 0.24));
    expect(maria.employer_cost).toBe(maria.gross + maria.cas_employer);
  });

  it('counts hours across midnight and flags past shifts nobody marked', () => {
    const r = computePayroll(
      base({
        rules: [rule({ roleKey: 'waiter', rate: 5000 }), rule({ roleKey: 'cook', payType: 'PER_SHIFT', rate: 60000 })],
        shifts: [shift('s-ana', '2026-11-02', '10:00', '18:00'), shift('s-ana', '2026-11-03', '20:00', '02:00'), shift('s-ion', '2026-11-02', '09:00', '17:00'), shift('s-ion', '2026-11-20', '09:00', '17:00', false), { ...shift('s-ion', '2026-11-21', '09:00', '17:00', false), status: 'DECLINED' }],
      }),
    );
    expect(r.lines.find((l) => l.name === 'Ana')).toMatchObject({ shifts: 2, hours: 14, base: 70000, gross: 70000, warnings: [] });
    expect(r.lines.find((l) => l.name === 'Ion')).toMatchObject({ shifts: 1, unmarked_shifts: 1, base: 60000, warnings: ['UNMARKED_SHIFTS'] });
    expect(r.timesheet.find((t) => t.name === 'Ana')!.hours_by_day).toEqual({ '2026-11-02': 8, '2026-11-03': 6 });
    expect(r.summary).toMatchObject({ people: 2, hours: 22, gross: 130000, unmarked_shifts: 1 });
  });

  it('adds commission on personal, shift or venue sales', () => {
    const [a, b] = shiftInterval('2026-11-02', '18:00', '23:00');
    const sales = [
      { total: 100000, paidAt: a + 3600_000, servedBy: 'u-ana' },
      { total: 50000, paidAt: a + 7200_000, servedBy: 'u-ion' },
      { total: 20000, paidAt: b + 3600_000, servedBy: 'u-ana' },
    ];
    const shifts = [shift('s-ana', '2026-11-02', '18:00', '23:00'), shift('s-ion', '2026-11-02', '18:00', '23:00'), shift('s-maria', '2026-11-02', '18:00', '23:00')];
    const r = computePayroll(
      base({
        sales,
        shifts,
        rules: [
          rule({ staffId: 's-ana', rate: 4000, commissionBasis: 'PERSONAL_SALES', commissionPct: 5 }),
          rule({ staffId: 's-ion', rate: 4000, commissionBasis: 'SHIFT_SALES', commissionPct: 2 }),
          rule({ staffId: 's-maria', payType: 'NONE', commissionBasis: 'VENUE_SALES', commissionPct: 1 }),
        ],
      }),
    );
    expect(r.lines.find((l) => l.name === 'Ana')).toMatchObject({ sales_base: 120000, commission: 6000 });
    expect(r.lines.find((l) => l.name === 'Ion')).toMatchObject({ sales_base: 150000, commission: 3000 });
    expect(r.lines.find((l) => l.name === 'Maria')).toMatchObject({ sales_base: 170000, commission: 1700 });
    expect(r.finance).toMatchObject({ revenue: 170000, orders: 3, avg_check_per_order: 56667 });
  });

  it('applies bonuses, reductions and other lines; advances and legal deductions only reduce what is due', () => {
    const r = computePayroll(
      base({
        rules: [rule({ roleKey: 'waiter', rate: 5000 })],
        shifts: [shift('s-ana', '2026-11-02', '10:00', '18:00')],
        adjustments: [
          { staffId: 's-ana', kind: 'BONUS', amount: 20000 },
          { staffId: 's-ana', kind: 'BONUS_REDUCTION', amount: 5000 },
          { staffId: 's-ana', kind: 'OTHER', amount: -1000 },
          { staffId: 's-ana', kind: 'ADVANCE', amount: 30000 },
          { staffId: 's-ana', kind: 'DEDUCTION_LEGAL', amount: 2000 },
        ],
      }),
    );
    expect(r.lines[0]).toMatchObject({ base: 40000, gross: 54000, advance: 30000, legal_deductions: 2000, due_before_tax: 22000 });
  });

  it('warns about pay under the minimum wage and work without a rule', () => {
    const r = computePayroll(
      base({
        rules: [rule({ roleKey: 'waiter', rate: 3000 }), rule({ roleKey: 'manager', payType: 'MONTHLY', rate: 500000 })],
        shifts: [shift('s-ana', '2026-11-02', '10:00', '18:00'), shift('s-ion', '2026-11-02', '10:00', '18:00')],
      }),
    );
    expect(r.lines.find((l) => l.name === 'Ana')!.warnings).toEqual(['BELOW_MIN_WAGE']);
    expect(r.lines.find((l) => l.name === 'Ion')!.warnings).toEqual(['NO_RULE']);
    expect(r.lines.find((l) => l.name === 'Maria')!.warnings).toEqual(['BELOW_MIN_WAGE']);
  });

  it('reports labor % and revenue per hour with hand-entered sales', () => {
    const r = computePayroll(base({ rules: [rule({ roleKey: 'waiter', rate: 5000 })], shifts: [shift('s-ana', '2026-11-02', '10:00', '20:00')], manualRevenue: 620000, guests: 0 }));
    expect(r.finance).toMatchObject({ revenue: 620000, revenue_manual: 620000, labor_cost: 62000, labor_pct: 0.1, revenue_per_labor_hour: 62000, avg_check_per_guest: null });
  });

  it('writes files Excel opens: BOM, ";" and "," decimals, the management-calculation note', () => {
    const r = computePayroll(base({ rules: [rule({ roleKey: 'waiter', rate: 3728 })], shifts: [shift('s-ana', '2026-11-02', '10:00', '17:30')] }));
    const csv = accrualsCsv(r, 'Beer Point');
    expect(csv.startsWith('﻿Управленческий расчёт Seatiko, не расчётная ведомость.')).toBe(true);
    expect(csv).toContain('Beer Point: начисления за 2026-11-01 — 2026-11-30');
    expect(csv).toContain('Ana;waiter;почасовая;1;7,5;279,6;0;0;0;0;279,6;0;0;279,6;67,1;346,7');
    const sheet = timesheetCsv(r, 'Beer Point');
    expect(sheet.split('\r\n')[3]).toMatch(/^Сотрудник;Роль;01\.11;02\.11;.*;30\.11;Всего часов$/);
    expect(sheet.split('\r\n')[4]).toBe(`Ana;waiter;;7,5${';'.repeat(28)};7,5`);
  });
});
