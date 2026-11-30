// Owner settings of a venue, ported from store/booking_rules.go and ops.go.
import { DEFAULT_MAX_VISIT_DURATION_MIN } from '../../catalog/domain/booking-rules.js';

export type RuleValues = {
  bookingIntervalMin: number;
  holdMinutes: number;
  /** null = the default (30). */
  preorderLeadMin: number | null;
  sessionStartBeforeMin: number;
  releaseBeforeMin: number;
  /** null = the default (30). */
  maxLateArrivalMin: number | null;
  /** null = every booking confirmed at once; N = bookings for N+ guests wait for the venue. */
  confirmMinGuests: number | null;
  /** null = 10 minutes for a called waitlist guest to come. */
  waitlistCallMin: number | null;
  visitDurationMin: number;
  maxVisitDurationMin: number;
};

const within = (v: number, min: number, max: number) => v >= min && v <= max;

/**
 * Interval and visit lengths: 0 = the default (they cannot be zero). Late arrival and preorder lead:
 * null = the default, 0 is a real zero. Hold, seating lead and walk-in release: 0 is a real zero.
 */
export function validBookingRules(v: RuleValues): boolean {
  const zeroIsDefault: Array<[number, number, number]> = [
    [v.bookingIntervalMin, 15, 120],
    [v.visitDurationMin, 30, 360],
    [v.maxVisitDurationMin, 60, 480],
  ];
  if (zeroIsDefault.some(([value, min, max]) => value !== 0 && !within(value, min, max))) return false;
  if (!within(v.holdMinutes, 0, 60) || !within(v.sessionStartBeforeMin, 0, 180) || !within(v.releaseBeforeMin, 0, 60)) return false;
  if (v.preorderLeadMin !== null && !within(v.preorderLeadMin, 0, 180)) return false;
  // "I'm coming" can never wait less than the table is held anyway.
  if (v.maxLateArrivalMin !== null && (!within(v.maxLateArrivalMin, 0, 120) || v.maxLateArrivalMin < v.holdMinutes)) return false;
  if (v.confirmMinGuests !== null && (!Number.isInteger(v.confirmMinGuests) || !within(v.confirmMinGuests, 1, 50))) return false;
  if (v.waitlistCallMin !== null && (!Number.isInteger(v.waitlistCallMin) || !within(v.waitlistCallMin, 2, 60))) return false;
  const maxVisit = v.maxVisitDurationMin > 0 ? v.maxVisitDurationMin : DEFAULT_MAX_VISIT_DURATION_MIN;
  return v.visitDurationMin === 0 || v.visitDurationMin <= maxVisit;
}

/** Table position on the floor plan, kept off the edges. */
export const clampX = (x: number) => Math.min(0.92, Math.max(0.08, x));
export const clampY = (y: number) => Math.min(0.88, Math.max(0.12, y));

/** Alcohol is always 18+ (normalizeAgeRestriction). */
export const ageRestricted = (item: { containsAlcohol: boolean; requiresAge18: boolean }) => item.containsAlcohol || item.requiresAge18;
