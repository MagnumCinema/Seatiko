// Booking and preorder rules ported from store/memory.go, booking_rules.go and preorder.go.
import { lateArrivalLimit, maxVisitMinutes, MIN_VISIT_DURATION_MIN, preorderLead, visitMinutes, type BookingRules } from '../../catalog/domain/booking-rules.js';

export { DEFAULT_MAX_LATE_ARRIVAL_MIN, DEFAULT_PREORDER_LEAD_MIN } from '../../catalog/domain/booking-rules.js';

const MIN = 60_000;

/** A guest may hold one active booking (confirmed or checked in, from 3 h ago on). */
export const ACTIVE_BOOKING_LOOKBACK_MS = 3 * 3600_000;
export const MAX_PREORDER_LINES = 30;
export const MAX_PREORDER_QTY = 20;
export const AGE_CHECK_PENDING = 'PENDING_AGE_CHECK';
/** A booking comment ("window seat, birthday"); the site counts it the same way (textarea maxLength). */
export const MAX_NOTES_LENGTH = 300;

/**
 * A booking comment as stored: line breaks kept (\r\n → \n), tabs become spaces, other control and
 * invisible formatting characters (bidi overrides, zero-width) removed, ends trimmed. The cabinet and
 * the CRM show it as typed, so nothing there can reorder or hide text.
 */
export function cleanNotes(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    // oxlint-disable-next-line no-control-regex -- removing control characters is the point
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/g, '')
    .trim();
}

/** null = the venue keeps the default; 0 is a real zero. */
export type VenueRules = BookingRules & { maxLateArrivalMin: number | null; preorderLeadMin: number | null };

/** Booking length: the guest's choice (0 = venue default), within [30 min, venue max]. Undefined when invalid. */
export function bookingDuration(v: BookingRules, requested: number): number | undefined {
  const d = requested === 0 ? visitMinutes(v) : requested;
  return d < MIN_VISIT_DURATION_MIN || d > maxVisitMinutes(v) ? undefined : d;
}

/** How late "I'm coming" may announce arriving; never less than the hold time. */
export function maxLateArrivalMinutes(v: VenueRules): number {
  return Math.max(lateArrivalLimit(v), v.holdMinutes);
}

/**
 * When an expected guest who has not sat down becomes a no-show (APP_LOGIC §5.3): the table waits
 * hold_minutes after the booking time, or until the late arrival announced with "I'm coming", but
 * never longer than the venue's late-arrival limit.
 */
export function noShowAt(reservedFor: Date, expectedArrival: Date | null, v: VenueRules): Date {
  const hold = reservedFor.getTime() + v.holdMinutes * MIN;
  if (!expectedArrival) return new Date(hold);
  const late = Math.min(expectedArrival.getTime(), reservedFor.getTime() + maxLateArrivalMinutes(v) * MIN);
  return new Date(Math.max(hold, late));
}

/**
 * Statuses of a booking whose guest is still expected; they hold their tables. PENDING waits for the
 * venue to confirm; CHECKED_IN is "I'm coming" before sitting down (or seated).
 */
export const EXPECTED_STATUSES = ['PENDING', 'CONFIRMED', 'CHECKED_IN'];

/** Does a booking for this many guests wait for the venue to confirm it? */
export const needsConfirmation = (v: { confirmMinGuests: number | null }, guests: number) => v.confirmMinGuests !== null && guests >= v.confirmMinGuests;

/** Why a PENDING booking waits: large parties and frequent no-shows (BACKEND_TASKS №41). */
export type PendingReason = 'large_party' | 'frequent_no_shows';

/** Prefer the no-show reason when both apply so the owner sees why the guest needs a check. */
export function pendingReasonFor(opts: { largeParty: boolean; frequentNoShows: boolean }): PendingReason | '' {
  if (opts.frequentNoShows) return 'frequent_no_shows';
  if (opts.largeParty) return 'large_party';
  return '';
}

/**
 * Phone / walk-in bookings taken by venue staff (same gate as off-grid times): the no-show
 * policy does not run on the staff account that creates them (BACKEND_TASKS №41 review).
 */
export function staffTookBooking(source: string | undefined, isStaffActor: boolean): boolean {
  if (!isStaffActor) return false;
  const s = bookingSource(source);
  return s === 'PHONE' || s === 'WALK_IN';
}

/**
 * The window a booking holds its tables: [reserved_for, max(reserved_for, arrival) + duration + buffer);
 * the venue's turnover buffer keeps the table for clearing after the guests leave (BACKEND_TASKS №40).
 */
export function bookingWindow(reservedFor: Date, expectedArrival: Date | null, durationMin: number, bufferMin = 0): { from: Date; until: Date } {
  const from = expectedArrival && expectedArrival > reservedFor ? expectedArrival : reservedFor;
  return { from: reservedFor, until: new Date(from.getTime() + (durationMin + bufferMin) * MIN) };
}

/** Postgres tstzrange literal for a window. */
export const tstzrange = (w: { from: Date; until: Date }) => `[${w.from.toISOString()},${w.until.toISOString()})`;

const SOURCES = ['ANDROID', 'IOS', 'PHONE', 'WALK_IN'];
/** WEB unless the client says ANDROID, IOS, PHONE or WALK_IN. */
export function bookingSource(raw?: string): string {
  const s = (raw ?? '').toUpperCase();
  return SOURCES.includes(s) ? s : 'WEB';
}

/** When the kitchen starts a preorder: reserved_for − lead (default 30 min; 0 = at the booking time). */
export function preorderKitchenAt(reservedFor: Date, v: Pick<VenueRules, 'preorderLeadMin'>): Date {
  return new Date(reservedFor.getTime() - preorderLead(v) * MIN);
}

/** Merge repeated dishes, keep the guest's order of lines; undefined when a quantity or the line count is invalid. */
export function mergePreorderLines(items: Array<{ menu_item_id: string; qty: number }>): Array<{ id: string; qty: number }> | undefined {
  const qty = new Map<string, number>();
  for (const it of items) {
    if (!Number.isInteger(it.qty) || it.qty < 1 || it.qty > MAX_PREORDER_QTY) return undefined;
    qty.set(it.menu_item_id, (qty.get(it.menu_item_id) ?? 0) + it.qty);
  }
  if (qty.size === 0 || qty.size > MAX_PREORDER_LINES) return undefined;
  return [...qty].map(([id, n]) => ({ id, qty: Math.min(n, MAX_PREORDER_QTY) }));
}

/** 18+ items: marked so, or containing alcohol. */
export const requiresAge18 = (item: { requiresAge18: boolean; containsAlcohol: boolean }) => item.requiresAge18 || item.containsAlcohol;
