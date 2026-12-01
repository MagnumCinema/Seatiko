// Work shift rules, ported from store/ops.go; dates and times are also validated
// (Go only checked presence, see PLAN.md "Go gaps").

/** "HH:MM" → minutes from midnight, or undefined. */
export function shiftMinutes(hhmm: string): number | undefined {
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(hhmm.trim());
  if (!m) return undefined;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h <= 23 && min <= 59 ? h * 60 + min : undefined;
}

/** A real calendar date "YYYY-MM-DD". */
export function validDate(d: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d.trim());
  if (!m) return false;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return date.getUTCMonth() === Number(m[2]) - 1 && date.getUTCDate() === Number(m[3]);
}

/** Do two shifts of one day overlap? An end at or before the start runs past midnight; bad times count as overlap. */
export function shiftsOverlap(startA: string, endA: string, startB: string, endB: string): boolean {
  const s1 = shiftMinutes(startA);
  let e1 = shiftMinutes(endA);
  const s2 = shiftMinutes(startB);
  let e2 = shiftMinutes(endB);
  if (s1 === undefined || e1 === undefined || s2 === undefined || e2 === undefined) return true;
  if (e1 <= s1) e1 += 24 * 60;
  if (e2 <= s2) e2 += 24 * 60;
  return s1 < e2 && s2 < e1;
}

/** Date `days` after a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (YYYY-MM-DD). */
export const dayDiff = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export const SHIFT_RESPONSES = ['CONFIRMED', 'DECLINED', 'SWAP_REQUESTED'];

/** Hours of a shift (two decimals); an end at or before the start means it runs past midnight. */
export function shiftHours(start: string, end: string): number {
  const from = shiftMinutes(start);
  let to = shiftMinutes(end);
  if (from === undefined || to === undefined) return 0;
  if (to <= from) to += 24 * 60;
  return Math.round(((to - from) / 60) * 100) / 100;
}

// Server rules for a shift (BACKEND_TASKS №30): strict HH:MM, no zero length, nothing already over,
// no overlap with the person's other shifts (also across midnight and across their venues), and a
// warning when the rest between working days is under 11 hours (Labour Code art. 107).

/** Strict "HH:MM" (two digits each) → minutes, or undefined. */
export function strictMinutes(hhmm: string): number | undefined {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : undefined;
}

/** A shift on one continuous minute scale: the venue-local day number × 1440 + time; ends past midnight roll over. */
export function shiftSpan(date: string, start: string, end: string): { start: number; end: number } {
  const day = Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000) * 1440;
  const from = day + (strictMinutes(start) ?? shiftMinutes(start) ?? 0);
  let to = day + (strictMinutes(end) ?? shiftMinutes(end) ?? 0);
  if (to <= from) to += 1440;
  return { start: from, end: to };
}

export const MIN_REST_MINUTES = 11 * 60;
export type ShiftProblem = 'invalid_time' | 'zero_length' | 'ended' | 'overlap' | 'short_rest';
type Planned = { date: string; startTime: string; endTime: string };

/**
 * What is wrong with placing `c` among the person's other shifts, given the venue's local now
 * (`nowDay`, `nowMinutes`). Short rest counts only between different working days: a split shift
 * (10–14 and 18–22) is not a rest problem.
 */
export function shiftProblems(c: Planned, others: Planned[], nowDay: string, nowMinutes: number): ShiftProblem[] {
  const start = strictMinutes(c.startTime);
  const end = strictMinutes(c.endTime);
  if (!validDate(c.date) || start === undefined || end === undefined) return ['invalid_time'];
  if (start === end) return ['zero_length'];
  const mine = shiftSpan(c.date, c.startTime, c.endTime);
  const now = shiftSpan(nowDay, '00:00', '00:01').start + nowMinutes;
  if (mine.end <= now) return ['ended'];
  const spans = others.map((o) => ({ date: o.date, ...shiftSpan(o.date, o.startTime, o.endTime) }));
  if (spans.some((o) => o.start < mine.end && mine.start < o.end)) return ['overlap'];
  const shortRest = spans.some((o) => o.date !== c.date && (o.end <= mine.start ? mine.start - o.end : o.start - mine.end) < MIN_REST_MINUTES);
  return shortRest ? ['short_rest'] : [];
}
