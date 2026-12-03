// Opening hours of a venue, read from its `hours_text` line exactly as the site reads it
// (seatiko/apps/web/src/lib/venue-hours.ts and booking-slots.ts): what the booking window
// offers on a date is what the API accepts, so keep the two in step.
import { venueLocalParts } from '../../../core/time/time.js';
import type { DayHours as SpecDay, OpeningHoursSpec } from '../../../database/schema/catalog.js';

/** Minutes from the local midnight of the day; a close after midnight goes past 24:00 (1440). */
export type OpeningHours = { openMin: number; closeMin: number };
export const DEFAULT_OPENING_HOURS: OpeningHours = { openMin: 10 * 60, closeMin: 23 * 60 };

const DAY_MIN = 24 * 60;
const DAY_COUNT = 7;

/** The line's first "HH:MM–HH:MM", every day (the old reading, still used for free text). */
export function parseOpeningHours(text: string): OpeningHours {
  const m = /(\d{1,2}):(\d{2})\s*[–-]\s*(\d{1,2}):(\d{2})/.exec(text);
  if (!m) return DEFAULT_OPENING_HOURS;
  const open = Number(m[1]) * 60 + Number(m[2]);
  let close = Number(m[3]) * 60 + Number(m[4]);
  if (open >= DAY_MIN || close > DAY_MIN) return DEFAULT_OPENING_HOURS;
  if (close <= open) close += DAY_MIN;
  return { openMin: open, closeMin: close };
}

/** One day: closed, or open from `open` to `close` (minutes; close ≤ open = the next day, equal = round the clock). */
type DayHours = { closed: true } | { closed: false; open: number; close: number };

/** Prefixes of day names in RU / EN / RO, Monday first. */
const DAY_WORDS: string[][] = [
  ['пн', 'пон', 'mon', 'mo', 'lun', 'lu'],
  ['вт', 'вто', 'tue', 'tu', 'mar', 'ma'],
  ['ср', 'сре', 'wed', 'we', 'mie', 'mi'],
  ['чт', 'чет', 'thu', 'th', 'joi', 'jo'],
  ['пт', 'пят', 'fri', 'fr', 'vin', 'vi'],
  ['сб', 'суб', 'sat', 'sa', 'sâm', 'sam', 'sa'],
  ['вс', 'вос', 'sun', 'su', 'dum', 'du'],
];
const EVERY_DAY = /^(ежедневно|каждый день|без выходных|daily|every day|everyday|zilnic|în fiecare zi|in fiecare zi)$/;
const ROUND_THE_CLOCK = /^(круглосуточно|24\/7|24 часа|24ч|24h|non-?stop|nonstop|open 24 hours|24 de ore)$/;
const CLOSED = /^(выходной|выходные дни|закрыто|не работает|closed|day off|off|închis|inchis|liber|zi liberă|zi libera)$/;
/** Words between days and times that carry no meaning. */
const FILLER = /^(с|до|по|from|to|de|la|până|pana|și|si|и|and|:|—|–|-)$/;

/** "10:00" → 600; "24:00" → 0 (midnight); invalid → null. */
function parseClock(value: string): number | null {
  const m = /^(\d{1,2})[:.](\d{2})$/.exec(value.trim());
  if (!m) return null;
  const hours = Number(m[1]);
  const minutes = Number(m[2]);
  if (minutes > 59 || hours > 24 || (hours === 24 && minutes !== 0)) return null;
  return (hours * 60 + minutes) % DAY_MIN;
}

function dayIndex(word: string): number | null {
  for (let i = 0; i < DAY_COUNT; i += 1) {
    if (DAY_WORDS[i].some((prefix) => word === prefix || (prefix.length >= 3 && word.startsWith(prefix)))) return i;
  }
  return null;
}

function rangeDays(from: number, to: number): number[] {
  const days: number[] = [];
  for (let step = 0, day = from; step < DAY_COUNT; step += 1, day = (day + 1) % DAY_COUNT) {
    days.push(day);
    if (day === to) break;
  }
  return days;
}

type Token = { kind: 'days'; days: number[] } | { kind: 'range'; open: number; close: number } | { kind: 'closed' } | { kind: 'always' };

/** Day lists, time ranges and closed / 24h markers of a line; null when a part is not understood. */
function tokenize(text: string): Token[] | null {
  const tokens: Token[] = [];
  let rest = text.toLowerCase().replace(/[–—−]/g, '-').replace(/\s+/g, ' ').trim();
  const patterns: Array<[RegExp, (m: RegExpExecArray) => Token | null]> = [
    [
      /^(\d{1,2}[:.]\d{2})\s*(?:-|до|to|până la|pana la|la)\s*(\d{1,2}[:.]\d{2})/,
      (m) => {
        const open = parseClock(m[1]);
        const close = parseClock(m[2]);
        if (open === null || close === null) return null;
        return open === close ? { kind: 'always' } : { kind: 'range', open, close };
      },
    ],
    [/^(ежедневно|каждый день|без выходных|daily|every ?day|zilnic|[îi]n fiecare zi)/, () => ({ kind: 'days', days: rangeDays(0, 6) })],
    [/^(круглосуточно|24\/7|24 часа|24ч|24h|non-?stop|open 24 hours|24 de ore)/, () => ({ kind: 'always' })],
    [/^(выходной|выходные дни|закрыто|не работает|closed|day off|off\b|[îi]nchis|liber[ăa]?|zi liber[ăa])/, () => ({ kind: 'closed' })],
    [
      /^([a-zа-яăâîșşțţ]+)\.?\s*-\s*([a-zа-яăâîșşțţ]+)\.?/,
      (m) => {
        const from = dayIndex(m[1]);
        const to = dayIndex(m[2]);
        return from === null || to === null ? null : { kind: 'days', days: rangeDays(from, to) };
      },
    ],
    [
      /^([a-zа-яăâîșşțţ]+)\.?/,
      (m) => {
        const day = dayIndex(m[1]);
        if (day !== null) return { kind: 'days', days: [day] };
        return FILLER.test(m[1]) ? { kind: 'days', days: [] } : null;
      },
    ],
  ];
  while (rest) {
    const separator = /^[\s,;|/:]+/.exec(rest);
    if (separator) {
      rest = rest.slice(separator[0].length);
      continue;
    }
    let matched = false;
    for (const [pattern, build] of patterns) {
      const m = pattern.exec(rest);
      if (!m) continue;
      const token = build(m);
      if (!token) return null;
      if (!(token.kind === 'days' && token.days.length === 0)) tokens.push(token);
      rest = rest.slice(m[0].length);
      matched = true;
      break;
    }
    if (!matched) {
      const filler = /^(\S+)/.exec(rest);
      if (filler && FILLER.test(filler[1])) {
        rest = rest.slice(filler[1].length);
        continue;
      }
      return null;
    }
  }
  return tokens;
}

/**
 * The week of a day-by-day line ("Пн выходной, Вт–Чт 10:00–23:00, Пт 10:00–01:00", "круглосуточно"),
 * Monday first; days the line does not mention are closed. Null for free text the week model
 * cannot hold (then the first range applies every day).
 */
export function parseWeekHours(text: string | null | undefined): DayHours[] | null {
  const source = (text ?? '').trim();
  if (!source) return null;
  const whole = source.toLowerCase();
  if (ROUND_THE_CLOCK.test(whole)) return Array.from({ length: DAY_COUNT }, () => ({ closed: false, open: 0, close: 0 }));
  if (EVERY_DAY.test(whole) || CLOSED.test(whole)) return null;
  const tokens = tokenize(source);
  if (!tokens || tokens.length === 0) return null;

  const week: Array<DayHours | null> = Array.from({ length: DAY_COUNT }, () => null);
  let pending: number[] = [];
  let lastDays: number[] = [];
  const assign = (value: DayHours) => {
    const days = pending.length ? pending : lastDays.length ? null : rangeDays(0, 6);
    if (!days) return false;
    for (const day of days) {
      if (week[day] !== null) return false; // a day twice = two ranges a day or a contradiction
      week[day] = value;
    }
    lastDays = days;
    pending = [];
    return true;
  };
  for (const token of tokens) {
    if (token.kind === 'days') {
      for (const day of token.days) if (!pending.includes(day)) pending.push(day);
      continue;
    }
    const value: DayHours =
      token.kind === 'closed' ? { closed: true } : token.kind === 'always' ? { closed: false, open: 0, close: 0 } : { closed: false, open: token.open, close: token.close };
    if (!assign(value)) return null;
  }
  if (pending.length) return null;
  const days = week.map((day) => day ?? ({ closed: true } as DayHours));
  return days.some((day) => !day.closed) ? days : null;
}

function dayOpeningHours(day: DayHours): OpeningHours | null {
  if (day.closed) return null;
  if (day.open === day.close) return { openMin: day.open, closeMin: day.open + DAY_MIN };
  return { openMin: day.open, closeMin: day.close > day.open ? day.close : day.close + DAY_MIN };
}

/** Hours on a weekday (0 = Monday): a day-by-day line gives that day's (null on a day off), any other line its first range. */
export function hoursOnWeekday(text: string | null | undefined, weekday: number): OpeningHours | null {
  const week = parseWeekHours(text);
  return week ? dayOpeningHours(week[weekday]) : parseOpeningHours(text ?? '');
}

/** Monday = 0 … Sunday = 6 of a venue-local calendar date. */
export function weekdayOf(local: { year: number; month: number; day: number }): number {
  return (new Date(Date.UTC(local.year, local.month - 1, local.day)).getUTCDay() + 6) % 7;
}

/** Days since the epoch of a venue-local calendar date (to count days between dates). */
export function localDayNumber(local: { year: number; month: number; day: number }): number {
  return Date.UTC(local.year, local.month - 1, local.day) / (DAY_MIN * 60_000);
}

/** The venue-local hours of the day an instant falls on. */
export function hoursOnDayOf(text: string | null | undefined, instant: Date): OpeningHours | null {
  return hoursOnWeekday(text, weekdayOf(venueLocalParts(instant)));
}

// —— Structured hours (BACKEND_TASKS №32): by weekday with exceptions by date ——

/** Where a venue's hours come from: `opening_hours` when set, else its `hours_text` line. */
export type HoursSource = { hoursText: string; openingHours?: OpeningHoursSpec | null };

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const ISO_DATE = /^(\d{4})-(\d\d)-(\d\d)$/;
/** At most this many dated exceptions (holidays, short days) are kept. */
export const MAX_HOURS_EXCEPTIONS = 60;

const clockMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

function validIsoDate(raw: string): boolean {
  const m = ISO_DATE.exec(raw);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/**
 * Why structured hours are refused, or null: seven days (Monday first), times 00:00–23:59, at least one
 * working day; exceptions on real, distinct dates, either closed or with valid times.
 */
export function openingHoursProblem(spec: OpeningHoursSpec): 'invalid_hours' | 'no_working_day' | null {
  if (!Array.isArray(spec.week) || spec.week.length !== DAY_COUNT) return 'invalid_hours';
  if (spec.week.some((d) => d !== null && (!HHMM.test(d.open) || !HHMM.test(d.close)))) return 'invalid_hours';
  if (!spec.week.some((d) => d !== null)) return 'no_working_day';
  const exceptions = spec.exceptions ?? [];
  if (exceptions.length > MAX_HOURS_EXCEPTIONS) return 'invalid_hours';
  if (new Set(exceptions.map((e) => e.date)).size !== exceptions.length) return 'invalid_hours';
  for (const e of exceptions) {
    if (!validIsoDate(e.date) || (e.note ?? '').length > 80) return 'invalid_hours';
    if (!e.closed && (!e.open || !e.close || !HHMM.test(e.open) || !HHMM.test(e.close))) return 'invalid_hours';
  }
  return null;
}

/** Exceptions sorted by date, closed ones without times, notes trimmed (empty dropped). */
export function normalizeOpeningHours(spec: OpeningHoursSpec): OpeningHoursSpec {
  return {
    week: spec.week.map((d) => (d ? { open: d.open, close: d.close } : null)),
    exceptions: [...(spec.exceptions ?? [])]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((e) => ({ date: e.date, closed: Boolean(e.closed), ...(e.closed ? {} : { open: e.open, close: e.close }), ...(e.note?.trim() ? { note: e.note.trim() } : {}) })),
  };
}

const RU_DAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

/**
 * The `hours_text` line for older clients, in the cabinet's format: "Пн выходной, Вт–Чт 10:00–23:00,
 * Пт 10:00–01:00, Сб–Вс 10:00–23:00"; neighbouring days with the same hours are joined, a day round the
 * clock reads 00:00–24:00 and every day round the clock "круглосуточно".
 */
export function hoursTextOf(spec: OpeningHoursSpec): string {
  const label = (d: SpecDay | null) => (d === null ? 'выходной' : d.open === d.close ? '00:00–24:00' : `${d.open}–${d.close}`);
  if (spec.week.every((d) => d !== null && d.open === d.close)) return 'круглосуточно';
  const parts: string[] = [];
  for (let i = 0; i < DAY_COUNT; ) {
    let j = i;
    while (j + 1 < DAY_COUNT && label(spec.week[j + 1]) === label(spec.week[i])) j += 1;
    parts.push(`${i === j ? RU_DAYS[i] : `${RU_DAYS[i]}–${RU_DAYS[j]}`} ${label(spec.week[i])}`);
    i = j + 1;
  }
  return parts.join(', ');
}

function fromClock(open: string, close: string): OpeningHours {
  const o = clockMin(open);
  const c = clockMin(close);
  if (o === c) return { openMin: o, closeMin: o + DAY_MIN };
  return { openMin: o, closeMin: c > o ? c : c + DAY_MIN };
}

/**
 * The hours of a venue-local date: its dated exception, else its weekday in `opening_hours`, else what
 * `hours_text` says for the weekday. null = closed that day.
 */
export function hoursOnDate(v: HoursSource, local: { year: number; month: number; day: number }): OpeningHours | null {
  const spec = v.openingHours;
  if (spec?.week?.length === DAY_COUNT) {
    const iso = `${String(local.year).padStart(4, '0')}-${String(local.month).padStart(2, '0')}-${String(local.day).padStart(2, '0')}`;
    const exception = spec.exceptions?.find((e) => e.date === iso);
    if (exception) return exception.closed || !exception.open || !exception.close ? null : fromClock(exception.open, exception.close);
    const day = spec.week[weekdayOf(local)];
    return day ? fromClock(day.open, day.close) : null;
  }
  return hoursOnWeekday(v.hoursText, weekdayOf(local));
}

/** The calendar day before a venue-local date. */
export function previousDay(local: { year: number; month: number; day: number }): { year: number; month: number; day: number } {
  const d = new Date(Date.UTC(local.year, local.month - 1, local.day) - DAY_MIN * 60_000);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}
