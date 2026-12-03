import { badRequest } from '../../../core/errors/domain-error.js';
import { venueLocalParts, venueLocalTime } from '../../../core/time/time.js';
import { queryValue, type RawQuery } from './list-query.js';

export const PERIOD_PRESETS = ['7d', '30d', '90d'] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];
/** The longest custom period (two years). */
const MAX_DAYS = 731;

/**
 * A period of the admin overview (BACKEND_TASKS №85), in whole local days of the venues' time zone:
 * [from, until). `previous` is the period of the same length right before it, for trends.
 */
export type OverviewPeriod = {
  preset: PeriodPreset | 'custom';
  /** First local day, YYYY-MM-DD. */
  from: string;
  /** Last local day (included), YYYY-MM-DD. */
  to: string;
  days: number;
  start: Date;
  until: Date;
  previous: { from: string; to: string; start: Date; until: Date };
};

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseDay(value: string, code: string): { year: number; month: number; day: number } {
  const m = DATE.exec(value);
  if (!m) throw badRequest(code);
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) throw badRequest(code);
  return { year, month, day };
}

/** The local calendar day `n` days after y-m-d (n may be negative). */
function shift(d: { year: number; month: number; day: number }, n: number) {
  const t = new Date(Date.UTC(d.year, d.month - 1, d.day + n));
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate() };
}

const iso = (d: { year: number; month: number; day: number }) => `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
const startOf = (d: { year: number; month: number; day: number }) => venueLocalTime(d.year, d.month, d.day, 0);

/**
 * `period=7d|30d|90d` (the last N days, today included) or `from`/`to` (YYYY-MM-DD, both included);
 * neither = no period (the overview is a snapshot, as before №85).
 */
export function parseOverviewPeriod(raw: RawQuery, now: Date): OverviewPeriod | null {
  const preset = queryValue(raw, 'period');
  const fromRaw = queryValue(raw, 'from');
  const toRaw = queryValue(raw, 'to');
  if (!preset && !fromRaw && !toRaw) return null;
  const today = venueLocalParts(now);
  let first: { year: number; month: number; day: number };
  let last: { year: number; month: number; day: number };
  let kind: OverviewPeriod['preset'];
  if (preset) {
    if (fromRaw || toRaw) throw badRequest('invalid_period');
    if (!(PERIOD_PRESETS as readonly string[]).includes(preset)) throw badRequest('invalid_period');
    kind = preset as PeriodPreset;
    const days = Number.parseInt(preset, 10);
    last = today;
    first = shift(today, -(days - 1));
  } else {
    if (!fromRaw) throw badRequest('invalid_from');
    first = parseDay(fromRaw, 'invalid_from');
    last = toRaw ? parseDay(toRaw, 'invalid_to') : today;
    kind = 'custom';
  }
  const start = startOf(first);
  const until = startOf(shift(last, 1));
  if (until <= start) throw badRequest('invalid_period');
  const days = Math.round((Date.UTC(last.year, last.month - 1, last.day) - Date.UTC(first.year, first.month - 1, first.day)) / 86_400_000) + 1;
  if (days > MAX_DAYS) throw badRequest('invalid_period');
  const prevFirst = shift(first, -days);
  const prevLast = shift(first, -1);
  return {
    preset: kind,
    from: iso(first),
    to: iso(last),
    days,
    start,
    until,
    previous: { from: iso(prevFirst), to: iso(prevLast), start: startOf(prevFirst), until: start },
  };
}

/** A figure of the period next to the one before: the change and the change in % (null when there was nothing before). */
export function trend(current: number, previous: number): { value: number; previous: number; delta: number; delta_pct: number | null } {
  const delta = current - previous;
  return { value: current, previous, delta, delta_pct: previous === 0 ? null : Math.round((delta / previous) * 1000) / 10 };
}
