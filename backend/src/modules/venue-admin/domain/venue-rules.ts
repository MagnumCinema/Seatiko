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
  // BACKEND_TASKS №39–41; null = the Seatiko default.
  bookingHorizonDays: number | null;
  minNoticeMin: number | null;
  minPartySize: number | null;
  maxPartySize: number | null;
  turnoverBufferMin: number | null;
  freeCancelBeforeMin: number | null;
  /** null = default 3; 1–20 (off disables the rule). */
  noShowLimit: number | null;
  /** null = default confirm; off | confirm | block. */
  noShowLimitAction: string | null;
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
  const optional: Array<[number | null, number, number]> = [
    [v.bookingHorizonDays, 1, 90],
    [v.minNoticeMin, 0, 1440],
    [v.minPartySize, 1, 50],
    [v.maxPartySize, 1, 200],
    [v.turnoverBufferMin, 0, 60],
    [v.freeCancelBeforeMin, 0, 2880],
  ];
  if (optional.some(([value, min, max]) => value !== null && (!Number.isInteger(value) || !within(value, min, max)))) return false;
  if (v.noShowLimit !== null && (!Number.isInteger(v.noShowLimit) || !within(v.noShowLimit, 1, 20))) return false;
  if (v.noShowLimitAction !== null && v.noShowLimitAction !== 'off' && v.noShowLimitAction !== 'confirm' && v.noShowLimitAction !== 'block') {
    return false;
  }
  if (v.minPartySize !== null && v.maxPartySize !== null && v.minPartySize > v.maxPartySize) return false;
  const maxVisit = v.maxVisitDurationMin > 0 ? v.maxVisitDurationMin : DEFAULT_MAX_VISIT_DURATION_MIN;
  return v.visitDurationMin === 0 || v.visitDurationMin <= maxVisit;
}

/** Table position on the floor plan, kept off the edges. */
export const clampX = (x: number) => Math.min(0.92, Math.max(0.08, x));
export const clampY = (y: number) => Math.min(0.88, Math.max(0.12, y));

/** Alcohol is always 18+ (normalizeAgeRestriction). */
export const ageRestricted = (item: { containsAlcohol: boolean; requiresAge18: boolean }) => item.containsAlcohol || item.requiresAge18;
