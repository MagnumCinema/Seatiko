// Free booking starts per venue, ported from store/availability.go. Pure functions:
// the service loads venues, tables and active bookings, this decides.
import { formatTime, venueLocalParts, venueLocalTime } from '../../../core/time/time.js';
import { type BookingRules, DEFAULT_BOOKING_INTERVAL_MIN, horizonDays, minNotice, partyLimits, turnoverBuffer, venueBookingDuration, visitMinutes } from './booking-rules.js';
import { withinBookingDays } from './booking-time.js';
import { type HoursSource, hoursOnDate } from './opening-hours.js';

export { MIN_BOOKING_LEAD_MIN } from './booking-time.js';
export { DEFAULT_OPENING_HOURS, type OpeningHours, parseOpeningHours } from './opening-hours.js';

export const DEFAULT_AVAILABILITY_WINDOW_MIN = 90;
const MIN = 60_000;

export type AvailabilityVenue = BookingRules & HoursSource & {
  id: string;
  rating: number;
  // Venue settings (BACKEND_TASKS №39, №40); missing = the defaults.
  bookingHorizonDays?: number | null;
  minNoticeMin?: number | null;
  turnoverBufferMin?: number | null;
  minPartySize?: number | null;
  maxPartySize?: number | null;
  totalSeats?: number;
};
export type AvailabilityTable = {
  id: string;
  venueId: string;
  number: number;
  seats: number;
  status: string;
  occupiedSince: Date | null;
  reservedFor: Date | null;
};
/** Window an active booking blocks a table. */
export type Block = { tableId: string; from: Date; until: Date };

export type AvailabilityQuery = {
  /** Any instant inside the wanted local day. */
  day: Date;
  /** Wanted start; undefined = as soon as possible that day. */
  target?: Date;
  guests: number;
  durationMin: number;
  windowMin: number;
  limit: number;
  now: Date;
};

export type Slot = { starts_at: string; table_id: string; table_number: number };
/** Why a venue that fits (or does not) has no bookable slots for the query. */
export type UnavailableReason = 'closed' | 'fully_booked' | 'party_too_small' | 'too_many_guests' | 'no_tables' | 'outside_horizon';
export type VenueAvailability = {
  venue_id: string;
  duration_min: number;
  fits: boolean;
  exact: boolean;
  slots: Slot[];
  later_today?: Slot[];
  /** The party is larger than the venue books online: suggest a banquet request (event-inquiries). */
  too_many_guests?: true;
  /** Set when slots are empty: closed vs fully booked vs party size (book/discover reviews). */
  unavailable_reason?: UnavailableReason;
  /** This venue's opening window on the queried day (minutes from midnight); null = closed. */
  day_hours?: { open_min: number; close_min: number } | null;
};

/** When a seated or cleaning table should be free again. */
export function occupiedUntil(t: Pick<AvailabilityTable, 'occupiedSince'>, now: Date, visitMs: number): Date {
  let until = now.getTime() + 15 * MIN;
  if (t.occupiedSince) until = Math.max(until, t.occupiedSince.getTime() + visitMs);
  return new Date(until);
}

/** A seated session older than this is a forgotten one: no estimate is given for it. */
export const STALE_SESSION_MS = 12 * 3600_000;

/**
 * When a seated table should be free, for guests (BACKEND_TASKS №62): `occupied_since + visit`, cut at
 * the start of the table's next booking; null when it cannot be told honestly — no seating time, the
 * guests stayed longer than the visit, or the session is older than 12 hours.
 */
export function estimatedFreeAt(occupiedSince: Date | null, now: Date, visitMs: number, nextBookingAt?: Date | null): Date | null {
  if (!occupiedSince) return null;
  const since = occupiedSince.getTime();
  if (now.getTime() - since > STALE_SESSION_MS) return null;
  let at = since + visitMs;
  if (at <= now.getTime()) return null;
  if (nextBookingAt && nextBookingAt.getTime() > now.getTime() && nextBookingAt.getTime() < at) at = nextBookingAt.getTime();
  return new Date(at);
}

/** Would a booking [start, start+span) overlap the table's bookings or its live state? */
export function tableBusyAt(t: AvailabilityTable, blocks: Block[], start: Date, spanMs: number, now: Date, visitMs: number): boolean {
  const s = start.getTime();
  const e = s + spanMs;
  for (const b of blocks) if (b.tableId === t.id && s < b.until.getTime() && e > b.from.getTime()) return true;
  switch (t.status) {
    case 'OCCUPIED':
    case 'CLEANING':
      return s < occupiedUntil(t, now, visitMs).getTime();
    case 'RESERVED':
      return t.reservedFor !== null && s < t.reservedFor.getTime() + visitMs && e > t.reservedFor.getTime();
  }
  return false;
}

type FreeStart = { at: Date; slot: Slot };

/** Starts on the day's grid within its opening hours (by weekday; none on a day off or outside the 7 bookable days). */
function freeStarts(v: AvailabilityVenue, candidates: AvailabilityTable[], blocks: Block[], q: AvailabilityQuery, durationMin: number): FreeStart[] {
  const local = venueLocalParts(q.day);
  const hours = hoursOnDate(v, local);
  if (!hours || !withinBookingDays(q.day, q.now, horizonDays(v))) return [];
  const step = v.bookingIntervalMin > 0 ? v.bookingIntervalMin : DEFAULT_BOOKING_INTERVAL_MIN;
  // The table stays blocked for the buffer after the booking ends (clearing, setting).
  const spanMin = durationMin + turnoverBuffer(v);
  const earliest = q.now.getTime() + minNotice(v) * MIN;
  const visitMs = visitMinutes(v) * MIN;
  const out: FreeStart[] = [];
  for (let m = hours.openMin; m + durationMin <= hours.closeMin; m += step) {
    const start = venueLocalTime(local.year, local.month, local.day, m);
    if (start.getTime() < earliest) continue;
    const table = candidates.find((t) => !tableBusyAt(t, blocks, start, spanMin * MIN, q.now, visitMs));
    if (table) out.push({ at: start, slot: { starts_at: formatTime(start), table_id: table.id, table_number: table.number } });
  }
  return out;
}

/** One venue's free starts around the wanted time and the smallest fitting table for each. */
export function venueAvailability(v: AvailabilityVenue, tables: AvailabilityTable[], blocks: Block[], q: AvailabilityQuery): { result: VenueAvailability; starts: Date[] } {
  const durationMin = venueBookingDuration(v, q.durationMin);
  const local = venueLocalParts(q.day);
  const hours = hoursOnDate(v, local);
  const dayHours = hours ? { open_min: hours.openMin, close_min: hours.closeMin } : null;
  const result: VenueAvailability = { venue_id: v.id, duration_min: durationMin, fits: false, exact: false, slots: [], day_hours: dayHours };
  const limits = partyLimits({ ...v, totalSeats: v.totalSeats ?? tables.reduce((s, t) => s + t.seats, 0) });
  if (q.guests > limits.max) return { result: { ...result, too_many_guests: true, unavailable_reason: 'too_many_guests' }, starts: [] };
  if (q.guests < limits.min) return { result: { ...result, unavailable_reason: 'party_too_small' }, starts: [] };
  const candidates = tables
    .filter((t) => t.seats >= q.guests)
    .sort((a, b) => a.seats - b.seats || a.number - b.number);
  if (!candidates.length) return { result: { ...result, unavailable_reason: 'no_tables' }, starts: [] };
  result.fits = true;

  if (!hours || !withinBookingDays(q.day, q.now, horizonDays(v))) {
    result.unavailable_reason = hours ? 'outside_horizon' : 'closed';
    return { result, starts: [] };
  }

  const free = freeStarts(v, candidates, blocks, q, durationMin);
  if (!q.target) {
    const first = free.slice(0, q.limit);
    result.slots = first.map((f) => f.slot);
    if (!first.length) result.unavailable_reason = 'fully_booked';
    return { result, starts: first.map((f) => f.at) };
  }
  const target = q.target.getTime();
  const gap = (f: FreeStart) => Math.abs(f.at.getTime() - target);
  const near = free
    .filter((f) => gap(f) <= q.windowMin * MIN)
    .sort((a, b) => gap(a) - gap(b) || a.at.getTime() - b.at.getTime())
    .slice(0, q.limit)
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  result.slots = near.map((f) => f.slot);
  result.exact = near.some((f) => f.at.getTime() === target);
  if (!near.length) {
    result.later_today = free.slice(0, q.limit).map((f) => f.slot);
    result.unavailable_reason = free.length ? 'fully_booked' : 'fully_booked';
  }
  return { result, starts: near.map((f) => f.at) };
}

/** Exact time first, then the closest free start (seconds); venues with nothing last. */
export function availabilityRank(r: VenueAvailability, starts: Date[], target?: Date): number {
  if (!r.slots.length) return Infinity;
  if (r.exact) return 0;
  if (!target) return starts[0].getTime() / 1000;
  return Math.min(...starts.map((s) => Math.abs(s.getTime() - target.getTime()) / 1000));
}

/** Every venue's answer, sorted: rank, then rating, then id. */
export function searchAvailability(
  venues: AvailabilityVenue[],
  tables: AvailabilityTable[],
  blocks: Block[],
  q: AvailabilityQuery,
): VenueAvailability[] {
  const query = { ...q, limit: q.limit > 0 ? q.limit : 4, windowMin: q.windowMin > 0 ? q.windowMin : DEFAULT_AVAILABILITY_WINDOW_MIN };
  return venues
    .map((v) => {
      const { result, starts } = venueAvailability(v, tables.filter((t) => t.venueId === v.id), blocks, query);
      return { result, rank: availabilityRank(result, starts, query.target), rating: v.rating };
    })
    .sort((a, b) => (a.rank === b.rank ? 0 : a.rank < b.rank ? -1 : 1) || b.rating - a.rating || (a.result.venue_id < b.result.venue_id ? -1 : 1))
    .map((r) => r.result);
}
