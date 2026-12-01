// Reports of the owner cabinet over a period (BACKEND_TASKS №45), with the same definitions as the
// site had (lib/cabinet-analytics.ts): a booking belongs to the venue day of its visit; "bookings"
// counts every booking, cancelled ones included; "covers" adds party sizes without cancellations
// and no-shows; the no-show rate is measured over visits whose time has passed.
import { venueLocalParts } from '../../../core/time/time.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export type ReportBooking = { userId: string; start: number; status: string; guests: number; source: string; createdAt: number };
export type Outcome = 'arrived' | 'not_marked' | 'upcoming' | 'no_show' | 'cancelled';

export const venueDay = (ms: number) => {
  const p = venueLocalParts(new Date(ms));
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
};
const venueHour = (ms: number) => venueLocalParts(new Date(ms)).hour;

/** CHECKED_IN before the visit is "I'm coming" (still ahead); CONFIRMED past the hold time was never marked. */
export function outcomeOf(b: Pick<ReportBooking, 'start' | 'status'>, now: number, holdMin: number): Outcome {
  if (b.status === 'CANCELLED') return 'cancelled';
  if (b.status === 'NO_SHOW') return 'no_show';
  if (b.status === 'CHECKED_IN') return b.start > now ? 'upcoming' : 'arrived';
  return b.start + holdMin * MINUTE > now ? 'upcoming' : 'not_marked';
}
const seats = (o: Outcome) => o === 'arrived' || o === 'not_marked' || o === 'upcoming';

export type Tally = { bookings: number; covers: number; parties: number; arrived: number; not_marked: number; upcoming: number; no_show: number; cancelled: number };
const emptyTally = (): Tally => ({ bookings: 0, covers: 0, parties: 0, arrived: 0, not_marked: 0, upcoming: 0, no_show: 0, cancelled: 0 });

function add(t: Tally, b: ReportBooking, now: number, holdMin: number) {
  const o = outcomeOf(b, now, holdMin);
  t.bookings++;
  if (seats(o)) {
    t.covers += b.guests;
    t.parties++;
  }
  t[o]++;
}

export function summarize(list: ReportBooking[], now: number, holdMin: number) {
  const t = emptyTally();
  for (const b of list) add(t, b, now, holdMin);
  const due = t.arrived + t.not_marked + t.no_show;
  return {
    ...t,
    avg_party: t.parties ? Math.round((t.covers / t.parties) * 100) / 100 : null,
    cancel_rate: t.bookings ? Math.round((t.cancelled / t.bookings) * 1000) / 1000 : null,
    no_show_rate: due ? Math.round((t.no_show / due) * 1000) / 1000 : null,
  };
}

/** One point per venue day of the period (empty days included). */
export function byDay(list: ReportBooking[], days: string[], now: number, holdMin: number) {
  const map = new Map(days.map((d) => [d, emptyTally()]));
  for (const b of list) {
    const t = map.get(venueDay(b.start));
    if (t) add(t, b, now, holdMin);
  }
  return days.map((day) => ({ day, ...map.get(day)! }));
}

/** Guests and bookings by the venue hour they are booked for (cancellations and no-shows left out of covers). */
export function byHour(list: ReportBooking[], now: number, holdMin: number) {
  const map = new Map<number, { hour: number; covers: number; bookings: number }>();
  for (const b of list) {
    const hour = venueHour(b.start);
    const h = map.get(hour) ?? { hour, covers: 0, bookings: 0 };
    h.bookings++;
    if (seats(outcomeOf(b, now, holdMin))) h.covers += b.guests;
    map.set(hour, h);
  }
  return [...map.values()].sort((a, b) => a.hour - b.hour);
}

/** ISO weekday of a venue day: 1 = Monday … 7 = Sunday. */
export const weekdayOf = (day: string) => {
  const d = new Date(`${day}T12:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
};

/** Guests per weekday, averaged over how many such days the period has. Monday first. */
export function byWeekday(list: ReportBooking[], days: string[], now: number, holdMin: number) {
  const rows = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, days: days.filter((d) => weekdayOf(d) === weekday).length, covers: 0, average: 0 }));
  for (const b of list) {
    if (!seats(outcomeOf(b, now, holdMin))) continue;
    rows[weekdayOf(venueDay(b.start)) - 1].covers += b.guests;
  }
  for (const r of rows) r.average = r.days ? Math.round((r.covers / r.days) * 10) / 10 : 0;
  return rows;
}

const sourceKey = (s: string) => (s === 'ANDROID' || s === 'IOS' ? 'APP' : ['WEB', 'PHONE', 'WALK_IN'].includes(s) ? s : 'OTHER');

/** Where the bookings came from, largest first (cancelled ones included). */
export function bySource(list: ReportBooking[]) {
  const counts = new Map<string, number>();
  for (const b of list) counts.set(sourceKey(b.source), (counts.get(sourceKey(b.source)) ?? 0) + 1);
  return [...counts]
    .map(([source, count]) => ({ source, count, share: Math.round((count / list.length) * 1000) / 1000 }))
    .sort((a, b) => b.count - a.count);
}

/** How far ahead guests book (median hours) and the share booked on the day of the visit; walk-ins left out. */
export function leadTime(list: ReportBooking[]) {
  const booked = list.filter((b) => b.source !== 'WALK_IN');
  if (!booked.length) return null;
  const leads = booked.map((b) => Math.max(0, (b.start - b.createdAt) / HOUR)).sort((a, b) => a - b);
  const mid = Math.floor(leads.length / 2);
  const median = leads.length % 2 ? leads[mid] : (leads[mid - 1] + leads[mid]) / 2;
  const sameDay = booked.filter((b) => venueDay(b.createdAt) === venueDay(b.start)).length;
  return { median_hours: Math.round(median * 10) / 10, same_day_share: Math.round((sameDay / booked.length) * 1000) / 1000 };
}

/**
 * Guests with a visit in the period and how many had been here before. `history` holds the venue's
 * earlier bookings too; walk-ins and accountless bookings are not counted.
 */
export function returningGuests(period: ReportBooking[], history: ReportBooking[]) {
  const visit = (b: ReportBooking) => b.status !== 'CANCELLED' && b.status !== 'NO_SHOW' && b.userId && b.source !== 'WALK_IN';
  const last = new Map<string, number>();
  for (const b of period.filter(visit)) last.set(b.userId, Math.max(last.get(b.userId) ?? 0, b.start));
  let returning = 0;
  for (const [user, at] of last) if (history.some((b) => visit(b) && b.userId === user && b.start < at)) returning++;
  return { guests: last.size, returning };
}

/** Relative change of a count (null when the period before had none). */
export const change = (current: number, previous: number) => (previous ? Math.round(((current - previous) / previous) * 1000) / 1000 : null);
