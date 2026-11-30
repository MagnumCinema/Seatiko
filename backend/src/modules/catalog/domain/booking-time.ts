// When a booking may start (BACKEND_TASKS №38): the same rules the site's booking window
// applies (seatiko/apps/web/src/lib/booking-slots.ts), so a request the site would never
// send is refused, and nothing the site offers is.
import { venueLocalParts } from '../../../core/time/time.js';
import { DEFAULT_BOOKING_INTERVAL_MIN, DEFAULT_BOOKING_HORIZON_DAYS, DEFAULT_MIN_NOTICE_MIN, horizonDays, minNotice } from './booking-rules.js';
import { hoursOnWeekday, localDayNumber, weekdayOf } from './opening-hours.js';

/** Defaults (MIN_LEAD_MIN, BOOKING_DAYS_AHEAD on the web); a venue may set its own (№39). */
export const MIN_BOOKING_LEAD_MIN = DEFAULT_MIN_NOTICE_MIN;
export const BOOKING_DAYS_AHEAD = DEFAULT_BOOKING_HORIZON_DAYS;

const MIN = 60_000;
const DAY_MIN = 24 * 60;

/** Why a start is refused; the API answers 400 invalid_time with this as `reason`. */
export type BookingTimeProblem = 'too_soon' | 'too_far' | 'closed' | 'off_grid';

export type BookingTimeVenue = { hoursText: string; bookingIntervalMin: number; bookingHorizonDays?: number | null; minNoticeMin?: number | null };

/** Is this venue-local day still inside the booking window that starts today (`days` long)? */
export function withinBookingDays(day: Date, now: Date, days = BOOKING_DAYS_AHEAD): boolean {
  const ahead = localDayNumber(venueLocalParts(day)) - localDayNumber(venueLocalParts(now));
  return ahead >= 0 && ahead < days;
}

/**
 * Whether a booking [start, start + duration) fits the venue, or why not:
 * - not sooner than min_notice_min from now (15), on one of the booking_horizon_days (7) bookable days;
 * - inside the opening hours of its day: those of the start's own date, or of the evening
 *   before when that day closes after midnight; the end not after closing;
 * - on the venue's step from opening (booking_interval_min, default 30), unless `grid` is off
 *   (bookings staff take by phone or for walk-ins).
 */
export function bookingTimeProblem(v: BookingTimeVenue, start: Date, durationMin: number, now: Date, opts: { grid: boolean }): BookingTimeProblem | undefined {
  if (start.getTime() < now.getTime() + minNotice(v) * MIN) return 'too_soon';
  const local = venueLocalParts(start);
  const ahead = localDayNumber(local) - localDayNumber(venueLocalParts(now));
  if (ahead >= horizonDays(v)) return 'too_far';

  const minute = local.hour * 60 + local.minute;
  const weekday = weekdayOf(local);
  // Its own day, then the previous day's opening that runs past midnight.
  const candidates = [
    { hours: hoursOnWeekday(v.hoursText, weekday), at: minute },
    { hours: hoursOnWeekday(v.hoursText, (weekday + 6) % 7), at: minute + DAY_MIN },
  ];
  const fit = candidates.find((c) => c.hours && c.at >= c.hours.openMin && c.at + durationMin <= c.hours.closeMin);
  if (!fit?.hours) return 'closed';

  if (opts.grid) {
    const step = v.bookingIntervalMin > 0 ? v.bookingIntervalMin : DEFAULT_BOOKING_INTERVAL_MIN;
    const onMinute = local.second === 0 && start.getUTCMilliseconds() === 0;
    if (!onMinute || (fit.at - fit.hours.openMin) % step !== 0) return 'off_grid';
  }
  return undefined;
}
