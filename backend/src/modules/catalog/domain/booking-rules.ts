// Per-venue booking rule defaults (minutes), as store/booking_rules.go; the web
// client mirrors them in src/lib/venue-rules.ts.

export const DEFAULT_BOOKING_INTERVAL_MIN = 30;
export const DEFAULT_VISIT_DURATION_MIN = 90;
export const DEFAULT_MAX_VISIT_DURATION_MIN = 180;
export const MIN_VISIT_DURATION_MIN = 30;
export const DEFAULT_HOLD_MINUTES = 15;
export const DEFAULT_BOOKING_HORIZON_DAYS = 7;
export const DEFAULT_MIN_NOTICE_MIN = 15;
export const DEFAULT_FREE_CANCEL_BEFORE_MIN = 120;

/** Days ahead guests may book, today included (BACKEND_TASKS №39). */
export const horizonDays = (v: { bookingHorizonDays?: number | null }) => v.bookingHorizonDays ?? DEFAULT_BOOKING_HORIZON_DAYS;
/** Minutes ahead a booking must start at the soonest. */
export const minNotice = (v: { minNoticeMin?: number | null }) => v.minNoticeMin ?? DEFAULT_MIN_NOTICE_MIN;
/** Minutes a table stays blocked after a booking ends (BACKEND_TASKS №40). */
export const turnoverBuffer = (v: { turnoverBufferMin?: number | null }) => v.turnoverBufferMin ?? 0;
/** A guest cancelling later than this many minutes before the booking cancels late (BACKEND_TASKS №41). */
export const freeCancelBefore = (v: { freeCancelBeforeMin?: number | null }) => v.freeCancelBeforeMin ?? DEFAULT_FREE_CANCEL_BEFORE_MIN;

/** After this many no-shows in 180 days the venue's no-show action applies; null = 3 (valid range 1–20). */
export const DEFAULT_NO_SHOW_LIMIT = 3;
export const noShowLimit = (v: { noShowLimit?: number | null }) => {
  const n = v.noShowLimit;
  return n === null || n === undefined || n < 1 ? DEFAULT_NO_SHOW_LIMIT : n;
};

/** What happens when the guest reaches the no-show limit; null / unknown = confirm. */
export type NoShowLimitAction = 'off' | 'confirm' | 'block';
export const DEFAULT_NO_SHOW_LIMIT_ACTION: NoShowLimitAction = 'confirm';
export function noShowLimitAction(v: { noShowLimitAction?: string | null }): NoShowLimitAction {
  const a = v.noShowLimitAction;
  return a === 'off' || a === 'confirm' || a === 'block' ? a : DEFAULT_NO_SHOW_LIMIT_ACTION;
}

/**
 * Effect of the venue's no-show policy for a guest with this many no-shows in 180 days:
 * none (book as usual), confirm (PENDING), or block (reject create).
 */
export function frequentNoShowEffect(
  venue: { noShowLimit?: number | null; noShowLimitAction?: string | null },
  noShows: number,
): 'none' | 'confirm' | 'block' {
  const action = noShowLimitAction(venue);
  if (action === 'off') return 'none';
  return noShows >= noShowLimit(venue) ? action : 'none';
}

/**
 * Guests one booking may bring: the venue's limits, else 1 to every seat of its floor (the site
 * joins tables for larger parties). Bigger parties are pointed to a banquet request.
 */
export function partyLimits(v: { minPartySize?: number | null; maxPartySize?: number | null; totalSeats: number }): { min: number; max: number } {
  return { min: v.minPartySize ?? 1, max: v.maxPartySize ?? v.totalSeats };
}

/** Why guests cannot book a venue online (BACKEND_TASKS №60), for the text they see. */
export type BookingDisabledReason = 'not_published' | 'suspended' | 'no_tables' | 'paused_by_owner';

/** Null when the venue takes online bookings. */
export function bookingDisabledReason(v: { preview?: true; tableCount: number; bookingPaused: boolean; suspendedAt?: string | null }): BookingDisabledReason | null {
  if (v.preview) return 'not_published';
  // Taken off the site by an admin (BACKEND_TASKS №78).
  if (v.suspendedAt) return 'suspended';
  if (v.tableCount === 0) return 'no_tables';
  if (v.bookingPaused) return 'paused_by_owner';
  return null;
}

export const DEFAULT_MAX_LATE_ARRIVAL_MIN = 30;
export const DEFAULT_PREORDER_LEAD_MIN = 30;

/** Lateness a guest may announce with "I'm coming": the venue's value (0 is a real zero), unset = 30. */
export const lateArrivalLimit = (v: { maxLateArrivalMin: number | null }) => v.maxLateArrivalMin ?? DEFAULT_MAX_LATE_ARRIVAL_MIN;

/** Minutes before the booking the kitchen gets a preorder: the venue's value (0 = at the booking time), unset = 30. */
export const preorderLead = (v: { preorderLeadMin: number | null }) => v.preorderLeadMin ?? DEFAULT_PREORDER_LEAD_MIN;

export type BookingRules = {
  visitDurationMin: number;
  maxVisitDurationMin: number;
  bookingIntervalMin: number;
  holdMinutes: number;
};

/** Longest booking a guest may choose at this venue. */
export function maxVisitMinutes(v: BookingRules): number {
  return v.maxVisitDurationMin > 0 ? v.maxVisitDurationMin : DEFAULT_MAX_VISIT_DURATION_MIN;
}

/** Default booking length preselected for guests at this venue. */
export function visitMinutes(v: BookingRules): number {
  const d = v.visitDurationMin > 0 ? v.visitDurationMin : DEFAULT_VISIT_DURATION_MIN;
  return Math.min(d, maxVisitMinutes(v));
}

/** Booking lengths offered: the venue default plus half-hour steps from 1 h to the max. */
export function bookingDurationOptions(v: BookingRules): number[] {
  const max = maxVisitMinutes(v);
  const set = new Set([visitMinutes(v)]);
  for (let m = 60; m <= max; m += 30) set.add(m);
  return [...set].filter((m) => m >= MIN_VISIT_DURATION_MIN && m <= max).sort((a, b) => a - b);
}

/** Longest offered length not above the requested one (0 = venue default). */
export function venueBookingDuration(v: BookingRules, requested: number): number {
  if (requested <= 0) return visitMinutes(v);
  const options = bookingDurationOptions(v);
  let best = 0;
  for (const m of options) if (m <= requested) best = m;
  return best || options[0] || visitMinutes(v);
}


/**
 * Minutes a waitlist guest at `position` (1 = next) should expect: none while a free table is left
 * for them, else one table turnover per table that must free up first, spread over the floor.
 */
export function quotedWaitMinutes(position: number, freeTables: number, tableCount: number, turnoverMin: number): number {
  const ahead = position - freeTables;
  if (ahead <= 0) return 0;
  return Math.ceil((ahead * turnoverMin) / Math.max(1, tableCount));
}
