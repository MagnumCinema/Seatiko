// Shift series (BACKEND_TASKS №32): "2/2", "3/3" or any on/off cycle, or chosen weekdays, turned into
// ordinary work shifts. Pure rules; the service checks each shift as a single one (№30).
import { addDays, dayDiff, strictMinutes, validDate } from './shift-rules.js';

export type PatternKind = 'cycle' | 'weekdays';

export type PatternShape = {
  kind: PatternKind | (string & {});
  /** cycle: days on, then days off (2/2 → 2 and 2). */
  onDays: number;
  offDays: number;
  /** weekdays: 1 = Monday … 7 = Sunday. */
  weekdays: number[];
  /** The first day of the cycle. */
  startDate: string;
  endDate: string;
};

/** A series covers at most this many days at once (it can be extended by editing its end). */
export const MAX_PATTERN_DAYS = 92;
/** People in one series. */
export const MAX_PATTERN_MEMBERS = 30;
const MAX_CYCLE_PART = 14;

export type PatternProblem = 'invalid_kind' | 'invalid_cycle' | 'invalid_weekdays' | 'invalid_date' | 'invalid_range' | 'invalid_time' | 'invalid_phase' | 'no_staff';

/** Days in one turn of the cycle (7 for a weekly series). */
export const cycleLength = (p: Pick<PatternShape, 'kind' | 'onDays' | 'offDays'>) => (p.kind === 'cycle' ? p.onDays + p.offDays : 7);

/** Why a series cannot be made, or null; `from` is the first day it is (re)generated from (at most 92 days to its end). */
export function patternProblem(p: PatternShape & { startTime: string; endTime: string; members: Array<{ staffId: string; phase: number }> }, from = p.startDate): PatternProblem | null {
  if (p.kind !== 'cycle' && p.kind !== 'weekdays') return 'invalid_kind';
  if (p.kind === 'cycle' && (!Number.isInteger(p.onDays) || !Number.isInteger(p.offDays) || p.onDays < 1 || p.offDays < 1 || p.onDays > MAX_CYCLE_PART || p.offDays > MAX_CYCLE_PART)) {
    return 'invalid_cycle';
  }
  if (p.kind === 'weekdays' && (!p.weekdays.length || p.weekdays.some((d) => !Number.isInteger(d) || d < 1 || d > 7))) return 'invalid_weekdays';
  if (!validDate(p.startDate) || !validDate(p.endDate)) return 'invalid_date';
  if (!validDate(from)) return 'invalid_date';
  const first = dayDiff(p.startDate, from) > 0 ? from : p.startDate;
  if (dayDiff(p.startDate, p.endDate) < 0 || dayDiff(first, p.endDate) >= MAX_PATTERN_DAYS) return 'invalid_range';
  const start = strictMinutes(p.startTime);
  const end = strictMinutes(p.endTime);
  if (start === undefined || end === undefined || start === end) return 'invalid_time';
  if (!p.members.length || p.members.length > MAX_PATTERN_MEMBERS || new Set(p.members.map((m) => m.staffId)).size !== p.members.length) return 'no_staff';
  if (p.members.some((m) => !Number.isInteger(m.phase) || m.phase < 0 || m.phase >= cycleLength(p))) return 'invalid_phase';
  return null;
}

/** Monday = 1 … Sunday = 7 of a YYYY-MM-DD date. */
export const isoWeekday = (date: string) => ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

/**
 * Whether a person works on `date` in the series. In a cycle the phase shifts the person's turn: with
 * 2/2, phase 0 works the first two days from the start, phase 2 the next two (the other team).
 */
export function worksOn(p: PatternShape, phase: number, date: string): boolean {
  const d = dayDiff(p.startDate, date);
  if (d < 0 || dayDiff(date, p.endDate) < 0) return false;
  if (p.kind === 'weekdays') return p.weekdays.includes(isoWeekday(date));
  const len = cycleLength(p);
  return (((d - phase) % len) + len) % len < p.onDays;
}

/** The days a person works in the series from `from` (inclusive) to its end. */
export function workDays(p: PatternShape, phase: number, from: string): string[] {
  const first = dayDiff(p.startDate, from) > 0 ? from : p.startDate;
  const out: string[] = [];
  for (let date = first; dayDiff(date, p.endDate) >= 0; date = addDays(date, 1)) if (worksOn(p, phase, date)) out.push(date);
  return out;
}
