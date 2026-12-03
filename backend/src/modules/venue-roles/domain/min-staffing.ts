// Minimum staffing of a role (BACKEND_TASKS №31): "on these weekdays at least N people", for the whole
// day or for a time window ("Fri–Sat 18:00–23:00 — 4 waiters"). Same rules and the same coverage count
// as the planner in the web app (shift-schedule.ts), so the server and the page agree on "2 of 3".
import { randomUUID } from 'node:crypto';
import { badRequest } from '../../../core/errors/domain-error.js';
import type { StaffingRule } from '../../../database/schema/restaurant.js';
import { dayDiff, shiftSpan, strictMinutes } from '../../staff-team/domain/shift-rules.js';

export type { StaffingRule };

export const MAX_STAFFING_RULES = 6;
export const STAFFING_MAX = 20;

/** What a client may send; the shape is checked by the controller, the meaning here. */
export type StaffingRuleInput = { id?: string; days: number[]; from?: string; to?: string; min: number };

const RULE_ID = /^[A-Za-z0-9_-]{1,40}$/;

/**
 * The rules as stored: days unique and sorted, a window only with both ends, a stable id per rule.
 * 400 invalid_min_staffing on anything the planner could not show.
 */
export function cleanMinStaffing(input: readonly StaffingRuleInput[]): StaffingRule[] {
  if (input.length > MAX_STAFFING_RULES) throw badRequest('invalid_min_staffing', { reason: 'too_many_rules' });
  const seen = new Set<string>();
  return input.map((r) => {
    const days = [...new Set(r.days)].sort((a, b) => a - b);
    if (!days.length || days.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) throw badRequest('invalid_min_staffing', { reason: 'days' });
    if (!Number.isInteger(r.min) || r.min < 1 || r.min > STAFFING_MAX) throw badRequest('invalid_min_staffing', { reason: 'min' });
    const from = r.from?.trim() || undefined;
    const to = r.to?.trim() || undefined;
    if (!from !== !to) throw badRequest('invalid_min_staffing', { reason: 'window' });
    if (from && to && (strictMinutes(from) === undefined || strictMinutes(to) === undefined || from === to)) {
      throw badRequest('invalid_min_staffing', { reason: 'window' });
    }
    const id = r.id && RULE_ID.test(r.id) && !seen.has(r.id) ? r.id : `r${randomUUID().slice(0, 8)}`;
    seen.add(id);
    return { id, days, min: r.min, ...(from && to ? { from, to } : {}) };
  });
}

/** Rules read back from the database; anything malformed is skipped, never thrown. */
export function storedMinStaffing(raw: unknown): StaffingRule[] {
  if (!Array.isArray(raw)) return [];
  const out: StaffingRule[] = [];
  for (const item of raw) {
    try {
      out.push(...cleanMinStaffing([item as StaffingRuleInput]));
    } catch {
      // skip
    }
  }
  return out.slice(0, MAX_STAFFING_RULES);
}

/** ISO weekday of a YYYY-MM-DD date: 1 Monday … 7 Sunday. */
export const isoWeekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;

export const rulesForDate = (rules: readonly StaffingRule[], date: string) => rules.filter((r) => r.days.includes(isoWeekday(date)));

/** Counts toward the minimum: will most likely be worked (declined and swap-requested shifts do not). */
export const countsForCoverage = (status: string) => status === 'PENDING' || status === 'CONFIRMED';

export type CoverageShift = { staffId: string; date: string; startTime: string; endTime: string; status: string };
/** Minutes from the window day's midnight; past midnight goes over 1440. */
export type CoverageGap = { from: number; to: number; have: number };
export type RuleCoverage = { rule: StaffingRule; need: number; have: number; short: boolean; gaps: CoverageGap[] };

/**
 * How one rule is met on a date by one role's shifts (this day and its neighbours, for shifts across
 * midnight). Whole-day rules count people with a shift that day; window rules give the lowest head
 * count inside the window and the stretches below the minimum.
 */
export function ruleCoverage(rule: StaffingRule, date: string, roleShifts: readonly CoverageShift[]): RuleCoverage {
  const counted = roleShifts.filter((s) => countsForCoverage(s.status));
  if (!rule.from || !rule.to) {
    const have = new Set(counted.filter((s) => s.date === date).map((s) => s.staffId)).size;
    return { rule, need: rule.min, have, short: have < rule.min, gaps: [] };
  }
  const window = shiftSpan(date, rule.from, rule.to);
  // The head count changes only at shift edges inside the window.
  const edges = new Set<number>([window.start, window.end]);
  const spans: { start: number; end: number; staff: string }[] = [];
  for (const s of counted) {
    if (Math.abs(dayDiff(s.date, date)) > 1) continue;
    const sp = shiftSpan(s.date, s.startTime, s.endTime);
    if (sp.end <= window.start || sp.start >= window.end) continue;
    spans.push({ ...sp, staff: s.staffId });
    if (sp.start > window.start) edges.add(sp.start);
    if (sp.end < window.end) edges.add(sp.end);
  }
  const points = [...edges].sort((a, b) => a - b);
  const startOfDay = window.start - (strictMinutes(rule.from) ?? 0);
  let have = Infinity;
  const gaps: CoverageGap[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b] = [points[i], points[i + 1]];
    const people = new Set(spans.filter((s) => s.start <= a && s.end >= b).map((s) => s.staff)).size;
    have = Math.min(have, people);
    if (people >= rule.min) continue;
    const last = gaps[gaps.length - 1];
    if (last && last.to === a - startOfDay && last.have === people) last.to = b - startOfDay;
    else gaps.push({ from: a - startOfDay, to: b - startOfDay, have: people });
  }
  if (have === Infinity) have = 0;
  return { rule, need: rule.min, have, short: have < rule.min, gaps };
}

/** "HH:MM" of minutes from a day's midnight (past midnight wraps: 1530 → "01:30"). */
export const clockOf = (minutes: number) => {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

export type Shortage = { date: string; role: string; coverage: RuleCoverage };

/** Every rule below its minimum on these dates; `shifts` must include the day before and after the range. */
export function findShortages(roles: readonly { key: string; rules: readonly StaffingRule[] }[], shifts: readonly (CoverageShift & { role: string })[], dates: readonly string[]): Shortage[] {
  const out: Shortage[] = [];
  for (const { key, rules } of roles) {
    if (!rules.length) continue;
    const roleShifts = shifts.filter((s) => s.role === key);
    for (const date of dates) {
      const near = roleShifts.filter((s) => Math.abs(dayDiff(s.date, date)) <= 1);
      for (const rule of rulesForDate(rules, date)) {
        const coverage = ruleCoverage(rule, date, near);
        if (coverage.short) out.push({ date, role: key, coverage });
      }
    }
  }
  return out;
}
