// Pay for a period (BACKEND_TASKS №74): base pay from worked shifts or a monthly rate, commission on
// sales, the team's adjustments, the employer's CAS and the venue's labor %. A management calculation
// for the owner and the accountant; withholdings (CNAM, income tax) stay with the accountant.
import { venueLocalTime } from '../../../core/time/time.js';
import { addDays, dayDiff, shiftHours } from '../../staff-team/domain/shift-rules.js';

export const PAY_TYPES = ['HOURLY', 'PER_SHIFT', 'MONTHLY', 'NONE'] as const;
export const COMMISSION_BASES = ['NONE', 'PERSONAL_SALES', 'SHIFT_SALES', 'VENUE_SALES'] as const;
/** No FINE: money fines are not allowed (Labour Code art. 206), only a bonus reduction by set rules. */
export const ADJUSTMENT_KINDS = ['BONUS', 'BONUS_REDUCTION', 'ADVANCE', 'DEDUCTION_LEGAL', 'OTHER'] as const;
/** Legal minimum multipliers: a rule may raise them, never lower them. */
export const LEGAL_MINIMUM = { overtimeRate: 1.5, nightBonus: 0.5, holidayRate: 2 } as const;

export type PayRule = {
  roleKey: string;
  staffId: string;
  payType: string;
  /** Bani. */
  rate: number;
  commissionBasis: string;
  commissionPct: number;
  validFrom: string;
};
export type PayStaff = { id: string; name: string; role: string; userId: string };
export type PayShift = { staffId: string; date: string; startTime: string; endTime: string; status: string; workedStart: string | null; workedEnd: string | null };
/** A paid order: bani, when, and the staff account that served it. */
export type PaySale = { total: number; paidAt: number; servedBy: string };
export type PayAdjustment = { staffId: string; kind: string; amount: number };
export type PayRates = { cas: number; minWageHour: number; minWageMonth: number };

export type PayrollInput = {
  from: string;
  to: string;
  /** Today in the venue: planned shifts before it that nobody marked are flagged. */
  today: string;
  staff: PayStaff[];
  shifts: PayShift[];
  rules: PayRule[];
  sales: PaySale[];
  /** Bani entered by hand for days sold through another POS. */
  manualRevenue: number;
  adjustments: PayAdjustment[];
  rates: PayRates;
  /** Guests who came (for the average check per guest). */
  guests: number;
};

export type PayWarning = 'NO_RULE' | 'UNMARKED_SHIFTS' | 'BELOW_MIN_WAGE';

/** The newest rule on or before `day`: the person's own first, then their role's. */
export function ruleFor(rules: PayRule[], member: Pick<PayStaff, 'id' | 'role'>, day: string): PayRule | undefined {
  const newest = (list: PayRule[]) => list.filter((r) => r.validFrom <= day).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0];
  return newest(rules.filter((r) => r.staffId === member.id)) ?? newest(rules.filter((r) => !r.staffId && r.roleKey === member.role));
}

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** A worked shift as [start, end) instants in the venue's time zone (crossing midnight when end ≤ start). */
export function shiftInterval(date: string, start: string, end: string): [number, number] {
  const [y, m, d] = date.split('-').map(Number);
  const from = venueLocalTime(y, m, d, minutes(start)).getTime();
  const endDay = minutes(end) <= minutes(start) ? addDays(date, 1) : date;
  const [y2, m2, d2] = endDay.split('-').map(Number);
  return [from, venueLocalTime(y2, m2, d2, minutes(end)).getTime()];
}

const daysInMonth = (day: string) => {
  const [y, m] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/** Each calendar month the period touches, with its first and last day inside the period. */
function monthSlices(from: string, to: string): Array<{ first: string; last: string; days: number; monthDays: number }> {
  const out = [];
  let first = from;
  while (first <= to) {
    const monthEnd = `${first.slice(0, 8)}${String(daysInMonth(first)).padStart(2, '0')}`;
    const last = monthEnd < to ? monthEnd : to;
    out.push({ first, last, days: dayDiff(first, last) + 1, monthDays: daysInMonth(first) });
    first = addDays(last, 1);
  }
  return out;
}

const share = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 1000 : null);

export function computePayroll(input: PayrollInput) {
  const { from, to } = input;
  const inPeriod = (day: string) => day >= from && day <= to;
  const periodShifts = input.shifts.filter((s) => inPeriod(s.date) && s.status !== 'DECLINED');
  const worked = periodShifts.filter((s) => s.workedStart && s.workedEnd);
  const venueSales = input.sales.reduce((n, s) => n + s.total, 0);
  const staffById = new Map(input.staff.map((m) => [m.id, m]));

  const people = new Set<string>([...periodShifts.map((s) => s.staffId), ...input.adjustments.map((a) => a.staffId)]);
  for (const m of input.staff) if (ruleFor(input.rules, m, to)) people.add(m.id);

  const lines = [...people].flatMap((staffId) => {
    const member = staffById.get(staffId);
    if (!member) return [];
    const mine = worked.filter((s) => s.staffId === staffId);
    const unmarked = periodShifts.filter((s) => s.staffId === staffId && !(s.workedStart && s.workedEnd) && s.date < input.today).length;
    let hours = 0;
    let base = 0;
    let ruleMissing = false;
    for (const s of mine) {
      const h = shiftHours(s.workedStart!, s.workedEnd!);
      hours += h;
      const rule = ruleFor(input.rules, member, s.date);
      if (!rule) ruleMissing = true;
      else if (rule.payType === 'HOURLY') base += rule.rate * h;
      else if (rule.payType === 'PER_SHIFT') base += rule.rate;
    }
    // A monthly rate is paid for the share of each calendar month inside the period.
    for (const slice of monthSlices(from, to)) {
      const rule = ruleFor(input.rules, member, slice.last);
      if (rule?.payType === 'MONTHLY') base += (rule.rate * slice.days) / slice.monthDays;
    }

    const rule = ruleFor(input.rules, member, to);
    let salesBase = 0;
    if (rule?.commissionBasis === 'PERSONAL_SALES') salesBase = input.sales.filter((s) => member.userId && s.servedBy === member.userId).reduce((n, s) => n + s.total, 0);
    else if (rule?.commissionBasis === 'VENUE_SALES') salesBase = venueSales;
    else if (rule?.commissionBasis === 'SHIFT_SALES') {
      const intervals = mine.map((s) => shiftInterval(s.date, s.workedStart!, s.workedEnd!));
      salesBase = input.sales.filter((sale) => intervals.some(([a, b]) => sale.paidAt >= a && sale.paidAt < b)).reduce((n, s) => n + s.total, 0);
    }
    const commission = rule ? (salesBase * rule.commissionPct) / 100 : 0;

    const sum = (kind: string) => input.adjustments.filter((a) => a.staffId === staffId && a.kind === kind).reduce((n, a) => n + a.amount, 0);
    const bonus = sum('BONUS');
    const bonusReduction = sum('BONUS_REDUCTION');
    const other = sum('OTHER');
    const advance = sum('ADVANCE');
    const legalDeductions = sum('DEDUCTION_LEGAL');
    const gross = Math.round(base + commission + bonus - bonusReduction + other);
    const cas = Math.round(gross * input.rates.cas);

    const warnings: PayWarning[] = [];
    if (mine.length && ruleMissing) warnings.push('NO_RULE');
    if (unmarked) warnings.push('UNMARKED_SHIFTS');
    // Earned per hour (or a full-time monthly rate) under the legal minimum.
    const earnedPerHour = hours ? (base + commission) / 100 / hours : null;
    const paidByWork = rule && !ruleMissing && (rule.payType === 'HOURLY' || rule.payType === 'PER_SHIFT');
    if ((paidByWork && earnedPerHour !== null && earnedPerHour < input.rates.minWageHour) || (rule?.payType === 'MONTHLY' && rule.rate / 100 < input.rates.minWageMonth)) warnings.push('BELOW_MIN_WAGE');

    return [
      {
        staff_id: staffId,
        name: member.name,
        role: member.role,
        pay_type: rule?.payType ?? null,
        shifts: mine.length,
        unmarked_shifts: unmarked,
        hours: Math.round(hours * 100) / 100,
        base: Math.round(base),
        sales_base: salesBase,
        commission: Math.round(commission),
        bonus,
        bonus_reduction: bonusReduction,
        other,
        gross,
        advance,
        legal_deductions: legalDeductions,
        due_before_tax: gross - advance - legalDeductions,
        cas_employer: cas,
        employer_cost: gross + cas,
        warnings,
      },
    ];
  });
  lines.sort((a, b) => a.name.localeCompare(b.name, 'ru'));

  // Timesheet: hours worked per person and venue day.
  const timesheet = lines.map((l) => {
    const byDay: Record<string, number> = {};
    for (const s of worked.filter((x) => x.staffId === l.staff_id)) byDay[s.date] = Math.round(((byDay[s.date] ?? 0) + shiftHours(s.workedStart!, s.workedEnd!)) * 100) / 100;
    return { staff_id: l.staff_id, name: l.name, role: l.role, hours_by_day: byDay };
  });

  const total = (k: 'hours' | 'gross' | 'cas_employer' | 'employer_cost' | 'advance' | 'due_before_tax') => lines.reduce((n, l) => n + l[k], 0);
  const revenue = venueSales + input.manualRevenue;
  const hours = Math.round(total('hours') * 100) / 100;
  return {
    period: { from, to, days: dayDiff(from, to) + 1 },
    lines,
    timesheet,
    summary: {
      people: lines.length,
      hours,
      gross: total('gross'),
      cas_employer: total('cas_employer'),
      employer_cost: total('employer_cost'),
      advance: total('advance'),
      due_before_tax: total('due_before_tax'),
      unmarked_shifts: lines.reduce((n, l) => n + l.unmarked_shifts, 0),
    },
    finance: {
      revenue,
      revenue_orders: venueSales,
      revenue_manual: input.manualRevenue,
      orders: input.sales.length,
      labor_cost: total('employer_cost'),
      labor_pct: share(total('employer_cost'), revenue),
      revenue_per_labor_hour: hours ? Math.round(revenue / hours) : null,
      avg_check_per_order: input.sales.length ? Math.round(venueSales / input.sales.length) : null,
      avg_check_per_guest: input.guests ? Math.round(venueSales / input.guests) : null,
    },
    rates: input.rates,
  };
}

export type PayrollReport = ReturnType<typeof computePayroll>;
