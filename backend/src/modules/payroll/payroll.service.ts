import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors/domain-error.js';
import { Clock, formatDbTime, venueLocalParts, venueLocalTime } from '../../core/time/time.js';
import { addDays, dayDiff } from '../staff-team/domain/shift-rules.js';
import { VenueAccessService } from '../venue-access/venue-access.service.js';
import { VenueActivityService } from '../venue-activity/venue-activity.js';
import { computePayroll, LEGAL_MINIMUM, type PayrollReport } from './domain/payroll-calc.js';
import { accrualsCsv, timesheetCsv } from './domain/payroll-csv.js';
import type { AdjustmentBody, RuleBody } from './domain/payroll-input.js';
import { type PayAdjustmentRow, type PayPeriodRow, PayrollRepository, type PayRuleRow } from './payroll.repository.js';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 93;
const bani = (mdl: number) => Math.round(mdl * 100);
const mdl = (b: number) => Math.round(b) / 100;

const dayStart = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return venueLocalTime(y, m, d, 0);
};

export const presentRule = (r: PayRuleRow) => ({
  id: r.id,
  role: r.roleKey || undefined,
  staff_id: r.staffId || undefined,
  pay_type: r.payType,
  rate_mdl: mdl(r.rate),
  commission_basis: r.commissionBasis,
  commission_pct: r.commissionPct,
  overtime_rate: r.overtimeRate,
  night_bonus: r.nightBonus,
  holiday_rate: r.holidayRate,
  valid_from: r.validFrom,
  created_at: formatDbTime(r.createdAt),
});

const presentAdjustment = (a: PayAdjustmentRow) => ({
  id: a.id,
  staff_id: a.staffId,
  day: a.day,
  kind: a.kind,
  amount_mdl: mdl(a.amount),
  reason: a.reason,
  created_at: formatDbTime(a.createdAt),
});

const presentPeriod = (p: PayPeriodRow) => ({
  id: p.id,
  from: p.fromDay,
  to: p.toDay,
  status: p.status,
  locked_at: p.lockedAt ? formatDbTime(p.lockedAt) : undefined,
  exported_at: p.exportedAt ? formatDbTime(p.exportedAt) : undefined,
  export_count: p.exportCount,
});

/** Amounts of a report in MDL for the API (the calculation works in bani). */
function reportInMdl(r: PayrollReport) {
  const money = ['base', 'sales_base', 'commission', 'bonus', 'bonus_reduction', 'other', 'gross', 'advance', 'legal_deductions', 'due_before_tax', 'cas_employer', 'employer_cost'] as const;
  return {
    ...r,
    lines: r.lines.map((l) => ({ ...l, ...Object.fromEntries(money.map((k) => [k, mdl(l[k])])) })),
    summary: { ...r.summary, gross: mdl(r.summary.gross), cas_employer: mdl(r.summary.cas_employer), employer_cost: mdl(r.summary.employer_cost), advance: mdl(r.summary.advance), due_before_tax: mdl(r.summary.due_before_tax) },
    finance: {
      ...r.finance,
      revenue: mdl(r.finance.revenue),
      revenue_orders: mdl(r.finance.revenue_orders),
      revenue_manual: mdl(r.finance.revenue_manual),
      labor_cost: mdl(r.finance.labor_cost),
      revenue_per_labor_hour: r.finance.revenue_per_labor_hour === null ? null : mdl(r.finance.revenue_per_labor_hour),
      avg_check_per_order: r.finance.avg_check_per_order === null ? null : mdl(r.finance.avg_check_per_order),
      avg_check_per_guest: r.finance.avg_check_per_guest === null ? null : mdl(r.finance.avg_check_per_guest),
    },
  };
}

/**
 * Pay and venue finance (BACKEND_TASKS №74) for owners and managers with venue.finance; a staff member
 * reads only their own lines of closed periods. Every change is in the venue journal.
 */
@Injectable()
export class PayrollService {
  constructor(
    private readonly repo: PayrollRepository,
    private readonly access: VenueAccessService,
    private readonly activity: VenueActivityService,
    private readonly clock: Clock,
  ) {}

  private today(): string {
    const p = venueLocalParts(this.clock.now());
    return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
  }

  private period(q: { from?: string; to?: string }) {
    const today = this.today();
    const from = q.from || `${today.slice(0, 8)}01`;
    const to = q.to || today;
    if (!DAY_RE.test(from) || !DAY_RE.test(to) || to < from) throw badRequest('invalid_date');
    if (dayDiff(from, to) + 1 > MAX_DAYS) throw badRequest('period_too_long');
    return { from, to };
  }

  private finance(userId: string, id: string) {
    return this.access.requireCapability(userId, id, 'venue.finance');
  }

  private async closedCheck(venueId: string, day: string) {
    if (await this.repo.closedOn(venueId, day)) throw conflict('period_closed');
  }

  private log(venueId: string, actorId: string, action: string, label: string, note = '') {
    return this.activity.log({ venueId, actorId, action, target: { type: 'payroll', label }, note });
  }

  async taxRates() {
    return (await this.repo.allRates()).map((r) => ({ code: r.code, value: r.value, valid_from: r.validFrom, source: r.source }));
  }

  // Rules

  async rules(userId: string, id: string) {
    const venueId = await this.finance(userId, id);
    return { rules: (await this.repo.rules(venueId)).map(presentRule), legal_minimum: LEGAL_MINIMUM };
  }

  async createRule(userId: string, id: string, body: RuleBody) {
    const venueId = await this.finance(userId, id);
    const scope = await this.repo.scope(venueId);
    if (body.staff_id && !(await this.repo.staff(scope.ids)).some((m) => m.id === body.staff_id)) throw notFound('staff_not_found');
    const rule = await this.repo.insertRule({
      id: randomUUID(),
      venueId,
      roleKey: body.staff_id ? '' : (body.role ?? ''),
      staffId: body.staff_id ?? '',
      payType: body.pay_type,
      rate: bani(body.rate_mdl),
      commissionBasis: body.commission_basis,
      commissionPct: body.commission_pct,
      overtimeRate: body.overtime_rate,
      nightBonus: body.night_bonus,
      holidayRate: body.holiday_rate,
      validFrom: body.valid_from ?? this.today(),
      createdBy: userId,
      createdAt: this.clock.now().toISOString(),
    });
    await this.log(venueId, userId, 'PAY_RULE_SET', body.staff_id ? 'person' : (body.role ?? ''), `${body.pay_type} ${body.rate_mdl} MDL с ${rule.validFrom}`);
    return presentRule(rule);
  }

  async deleteRule(userId: string, id: string, ruleId: string) {
    const venueId = await this.finance(userId, id);
    const gone = await this.repo.deleteRule(venueId, ruleId);
    if (!gone) throw notFound('not_found');
    await this.log(venueId, userId, 'PAY_RULE_DELETED', gone.roleKey || 'person', `${gone.payType} с ${gone.validFrom}`);
  }

  // Adjustments

  async adjustments(userId: string, id: string, q: { from?: string; to?: string }) {
    const venueId = await this.finance(userId, id);
    const { from, to } = this.period(q);
    return (await this.repo.adjustments(venueId, from, to)).map(presentAdjustment);
  }

  async createAdjustment(userId: string, id: string, body: AdjustmentBody) {
    const venueId = await this.finance(userId, id);
    await this.closedCheck(venueId, body.day);
    const scope = await this.repo.scope(venueId);
    const member = (await this.repo.staff(scope.ids)).find((m) => m.id === body.staff_id);
    if (!member) throw notFound('staff_not_found');
    const row = await this.repo.insertAdjustment({
      id: randomUUID(),
      venueId,
      staffId: body.staff_id,
      day: body.day,
      kind: body.kind,
      amount: bani(body.amount_mdl),
      reason: body.reason,
      createdBy: userId,
      createdAt: this.clock.now().toISOString(),
    });
    await this.log(venueId, userId, 'PAY_ADJUSTMENT_ADDED', member.name || member.email, `${body.kind} ${body.amount_mdl} MDL: ${body.reason}`);
    return presentAdjustment(row);
  }

  async deleteAdjustment(userId: string, id: string, adjustmentId: string) {
    const venueId = await this.finance(userId, id);
    const row = await this.repo.adjustment(venueId, adjustmentId);
    if (!row) throw notFound('not_found');
    await this.closedCheck(venueId, row.day);
    await this.repo.deleteAdjustment(adjustmentId);
    await this.log(venueId, userId, 'PAY_ADJUSTMENT_DELETED', row.staffId, `${row.kind} ${mdl(row.amount)} MDL`);
  }

  // Worked shifts

  private async shiftFor(userId: string, id: string, shiftId: string) {
    const venueId = await this.access.requireCapability(userId, id, 'venue.finance', 'venue.shifts_manage');
    const shift = await this.repo.shift(shiftId);
    const scope = await this.repo.scope(venueId);
    if (!shift || !scope.ids.includes(shift.venueId)) throw notFound('not_found');
    await this.closedCheck(venueId, shift.date);
    return { venueId, shift };
  }

  async markWorked(userId: string, id: string, shiftId: string, body: { start?: string; end?: string }) {
    const { venueId, shift } = await this.shiftFor(userId, id, shiftId);
    if (shift.status === 'DECLINED') throw conflict('shift_declined');
    if (shift.date > this.today()) throw conflict('shift_in_future');
    const start = body.start ?? shift.startTime;
    const end = body.end ?? shift.endTime;
    await this.repo.setWorked(shiftId, start, end, userId, this.clock.now().toISOString());
    await this.activity.log({ venueId, actorId: userId, action: 'SHIFT_WORKED', target: { type: 'shift', id: shiftId, label: `${shift.staffName} ${shift.date}` }, note: `${start}–${end}` });
    return { shift_id: shiftId, worked_start: start, worked_end: end };
  }

  async unmarkWorked(userId: string, id: string, shiftId: string) {
    const { venueId, shift } = await this.shiftFor(userId, id, shiftId);
    await this.repo.setWorked(shiftId, null, null, userId, this.clock.now().toISOString());
    await this.activity.log({ venueId, actorId: userId, action: 'SHIFT_WORKED_CLEARED', target: { type: 'shift', id: shiftId, label: `${shift.staffName} ${shift.date}` } });
  }

  /** Every past, not declined, not yet marked shift of the period as worked at its planned times. */
  async markPlannedWorked(userId: string, id: string, q: { from?: string; to?: string }) {
    const venueId = await this.access.requireCapability(userId, id, 'venue.finance', 'venue.shifts_manage');
    const { from, to } = this.period(q);
    const scope = await this.repo.scope(venueId);
    const today = this.today();
    const at = this.clock.now().toISOString();
    let marked = 0;
    for (const s of await this.repo.shifts(scope.ids, from, to)) {
      if (s.status === 'DECLINED' || s.workedStart || s.date >= today || (await this.repo.closedOn(venueId, s.date))) continue;
      await this.repo.setWorked(s.id, s.startTime, s.endTime, userId, at);
      marked++;
    }
    if (marked) await this.log(venueId, userId, 'SHIFTS_WORKED_AS_PLANNED', `${from} — ${to}`, String(marked));
    return { marked };
  }

  // Revenue entered by hand

  async revenueDays(userId: string, id: string, q: { from?: string; to?: string }) {
    const venueId = await this.finance(userId, id);
    const { from, to } = this.period(q);
    return (await this.repo.revenueDays(venueId, from, to)).map((r) => ({ day: r.day, amount_mdl: mdl(r.amount), note: r.note }));
  }

  async setRevenueDay(userId: string, id: string, day: string, body: { amount_mdl: number | null; note?: string }) {
    const venueId = await this.finance(userId, id);
    if (!DAY_RE.test(day) || day > this.today()) throw badRequest('invalid_date');
    await this.closedCheck(venueId, day);
    await this.repo.setRevenueDay(venueId, day, body.amount_mdl === null ? null : bani(body.amount_mdl), body.note ?? '', userId, this.clock.now().toISOString());
    await this.log(venueId, userId, 'REVENUE_DAY_SET', day, body.amount_mdl === null ? '—' : `${body.amount_mdl} MDL`);
    return { day, amount_mdl: body.amount_mdl, note: body.note ?? '' };
  }

  // Reports and periods

  private async compute(venueId: string, from: string, to: string): Promise<PayrollReport> {
    const scope = await this.repo.scope(venueId);
    const start = dayStart(from);
    const end = dayStart(addDays(to, 1));
    const [staffRows, roleNames, shifts, rules, adjustments, revenue, rates, sales, guests] = await Promise.all([
      this.repo.staff(scope.ids),
      this.repo.roleNames(scope.ids),
      this.repo.shifts(scope.ids, from, to),
      this.repo.rules(venueId),
      this.repo.adjustments(venueId, from, to),
      this.repo.revenueDays(venueId, from, to),
      this.repo.rates(to),
      this.repo.sales(venueId, start, end),
      this.repo.guests(venueId, start, end),
    ]);
    const report = computePayroll({
      from,
      to,
      today: this.today(),
      staff: staffRows.map((m) => ({ id: m.id, name: m.name || m.email, role: m.role, userId: m.userId })),
      shifts,
      rules,
      sales: sales.map((s) => ({ total: s.total, paidAt: Date.parse(formatDbTime(s.paidAt)), servedBy: s.servedBy })),
      manualRevenue: revenue.reduce((n, r) => n + r.amount, 0),
      adjustments,
      rates: { cas: rates.get('CAS_EMPLOYER') ?? 0.24, minWageHour: rates.get('MIN_WAGE_HOUR') ?? 0, minWageMonth: rates.get('MIN_WAGE_MONTH') ?? 0 },
      guests,
    });
    // The venue's own names of its roles, so the report and the export read as in "Команда".
    return { ...report, lines: report.lines.map((l) => ({ ...l, role: roleNames.get(l.role) ?? l.role })), timesheet: report.timesheet.map((t) => ({ ...t, role: roleNames.get(t.role) ?? t.role })) };
  }

  async report(userId: string, id: string, q: { from?: string; to?: string }) {
    const venueId = await this.finance(userId, id);
    const { from, to } = this.period(q);
    return { venue_id: venueId, ...reportInMdl(await this.compute(venueId, from, to)) };
  }

  /** Bani report of a venue for others in the API (the CRM's aggregates, T7). */
  computeFor(venueId: string, from: string, to: string) {
    return this.compute(venueId, from, to);
  }

  async periods(userId: string, id: string) {
    const venueId = await this.finance(userId, id);
    return (await this.repo.periods(venueId)).map(presentPeriod);
  }

  async createPeriod(userId: string, id: string, q: { from?: string; to?: string }) {
    const venueId = await this.finance(userId, id);
    const { from, to } = this.period(q);
    if ((await this.repo.overlapping(venueId, from, to)).length) throw conflict('period_overlaps');
    const row = await this.repo.insertPeriod({ id: randomUUID(), venueId, fromDay: from, toDay: to, createdBy: userId, createdAt: this.clock.now().toISOString() });
    await this.log(venueId, userId, 'PAY_PERIOD_CREATED', `${from} — ${to}`);
    return presentPeriod(row);
  }

  private async ownPeriod(userId: string, id: string, periodId: string) {
    const venueId = await this.finance(userId, id);
    const period = await this.repo.period(venueId, periodId);
    if (!period) throw notFound('not_found');
    return { venueId, period };
  }

  async getPeriod(userId: string, id: string, periodId: string) {
    const { venueId, period } = await this.ownPeriod(userId, id, periodId);
    const report = period.status === 'DRAFT' ? await this.compute(venueId, period.fromDay, period.toDay) : (period.snapshot as unknown as PayrollReport);
    return { period: presentPeriod(period), report: reportInMdl(report) };
  }

  /** Locks the period: the report is kept as it is now and its days can no longer change. */
  async lock(userId: string, id: string, periodId: string) {
    const { venueId, period } = await this.ownPeriod(userId, id, periodId);
    if (period.status !== 'DRAFT') throw conflict('period_closed');
    const snapshot = await this.compute(venueId, period.fromDay, period.toDay);
    const row = await this.repo.updatePeriod(period.id, { status: 'LOCKED', snapshot: snapshot as unknown as Record<string, unknown>, lockedAt: this.clock.now().toISOString(), lockedBy: userId });
    await this.log(venueId, userId, 'PAY_PERIOD_LOCKED', `${period.fromDay} — ${period.toDay}`, `${mdl(snapshot.summary.gross)} MDL`);
    return presentPeriod(row);
  }

  /** Reopens a locked period that was not sent to the accountant yet. */
  async unlock(userId: string, id: string, periodId: string) {
    const { venueId, period } = await this.ownPeriod(userId, id, periodId);
    if (period.status === 'EXPORTED') throw conflict('period_exported');
    if (period.status !== 'LOCKED') throw conflict('period_not_locked');
    const row = await this.repo.updatePeriod(period.id, { status: 'DRAFT', snapshot: null, lockedAt: null, lockedBy: '' });
    await this.log(venueId, userId, 'PAY_PERIOD_REOPENED', `${period.fromDay} — ${period.toDay}`);
    return presentPeriod(row);
  }

  /** The accountant's file (accruals or the timesheet) of a locked period; marks it EXPORTED. */
  async export(userId: string, id: string, periodId: string, kind: string) {
    const { venueId, period } = await this.ownPeriod(userId, id, periodId);
    if (period.status === 'DRAFT') throw conflict('period_not_locked');
    if (kind !== 'accruals' && kind !== 'timesheet') throw badRequest('invalid_kind');
    const report = period.snapshot as unknown as PayrollReport;
    const { name } = await this.repo.scope(venueId);
    await this.repo.updatePeriod(period.id, { status: 'EXPORTED', exportedAt: this.clock.now().toISOString(), exportCount: period.exportCount + 1 });
    await this.log(venueId, userId, 'PAY_PERIOD_EXPORTED', `${period.fromDay} — ${period.toDay}`, kind);
    const csv = kind === 'accruals' ? accrualsCsv(report, name) : timesheetCsv(report, name);
    return { csv, filename: `seatiko-${kind === 'accruals' ? 'nachisleniya' : 'tabel'}-${period.fromDay}-${period.toDay}.csv` };
  }

  /** A staff member's own lines in the venue's closed periods. */
  async mine(userId: string, venueId: string) {
    if (!venueId) throw badRequest('venue_id_required');
    const scope = await this.repo.scope(venueId);
    const memberIds = new Set((await this.repo.memberships(scope.ids, userId)).map((m) => m.id));
    if (!memberIds.size) throw forbidden();
    const periods = await this.repo.closedPeriods(scope.ids);
    return periods.flatMap((p) => {
      const report = reportInMdl(p.snapshot as unknown as PayrollReport);
      const line = report.lines.find((l) => memberIds.has(l.staff_id));
      if (!line) return [];
      // What the employer pays on top is the owner's business, not part of the person's sheet.
      const own: Partial<typeof line> = { ...line };
      delete own.cas_employer;
      delete own.employer_cost;
      return [{ period: presentPeriod(p), line: own }];
    });
  }
}
