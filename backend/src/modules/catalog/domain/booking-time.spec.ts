import { partyLimits } from './booking-rules.js';
import { bookingTimeProblem } from './booking-time.js';
import { hoursOnWeekday, parseWeekHours } from './opening-hours.js';

// Europe/Chisinau is UTC+2 in winter: 19:00 local = 17:00Z. 2026-11-30 is a Monday.
const now = new Date('2026-11-30T06:00:00Z'); // Mon 08:00 local
const at = (iso: string) => new Date(iso);
const venue = (hoursText: string, bookingIntervalMin = 0) => ({ hoursText, bookingIntervalMin });
const grid = { grid: true };

describe('opening hours by weekday (same reading as the site)', () => {
  it('reads a day-by-day line, days off and closing after midnight', () => {
    const text = 'Пн выходной, Вт–Чт 10:00–23:00, Пт 10:00–01:00, Сб–Вс 12:00–23:00';
    expect(parseWeekHours(text)?.[0]).toEqual({ closed: true });
    expect(hoursOnWeekday(text, 0)).toBeNull();
    expect(hoursOnWeekday(text, 1)).toEqual({ openMin: 600, closeMin: 1380 });
    expect(hoursOnWeekday(text, 4)).toEqual({ openMin: 600, closeMin: 1500 });
    expect(hoursOnWeekday(text, 6)).toEqual({ openMin: 720, closeMin: 1380 });
  });

  it('reads English and Romanian lines and round the clock', () => {
    expect(hoursOnWeekday('Mon-Fri 09:00-18:00, Sat 10:00-16:00, Sun closed', 6)).toBeNull();
    expect(hoursOnWeekday('Mon-Fri 09:00-18:00, Sat 10:00-16:00, Sun closed', 5)).toEqual({ openMin: 600, closeMin: 960 });
    expect(hoursOnWeekday('Lun–Dum 12:00–01:00', 2)).toEqual({ openMin: 720, closeMin: 1500 });
    expect(hoursOnWeekday('круглосуточно', 3)).toEqual({ openMin: 0, closeMin: 1440 });
  });

  it('free text falls back to its first range every day, an empty line to 10:00–23:00', () => {
    expect(hoursOnWeekday('обычно с 11:00-22:00, по праздникам иначе', 0)).toEqual({ openMin: 660, closeMin: 1320 });
    expect(hoursOnWeekday('', 0)).toEqual({ openMin: 600, closeMin: 1380 });
  });
});

describe('bookingTimeProblem', () => {
  const daily = venue('Пн–Вс 10:00–22:00');

  it('accepts a start on the step inside the hours, ending by closing', () => {
    expect(bookingTimeProblem(daily, at('2026-11-30T17:00:00Z'), 90, now, grid)).toBeUndefined(); // Mon 19:00
    expect(bookingTimeProblem(daily, at('2026-11-30T18:30:00Z'), 90, now, grid)).toBeUndefined(); // 20:30–22:00
  });

  it('refuses the past, less than 15 minutes ahead and beyond the 7 bookable days', () => {
    expect(bookingTimeProblem(daily, at('2026-11-30T05:00:00Z'), 90, now, grid)).toBe('too_soon');
    expect(bookingTimeProblem(daily, at('2026-11-30T06:10:00Z'), 90, now, grid)).toBe('too_soon');
    expect(bookingTimeProblem(daily, at('2026-12-06T17:00:00Z'), 90, now, grid)).toBeUndefined(); // Sun, 6 days ahead
    expect(bookingTimeProblem(daily, at('2026-12-07T08:00:00Z'), 90, now, grid)).toBe('too_far'); // next Mon
    expect(bookingTimeProblem(daily, at('2027-11-30T17:00:00Z'), 90, now, grid)).toBe('too_far');
  });

  it('refuses outside the hours and a booking running past closing', () => {
    expect(bookingTimeProblem(daily, at('2026-12-01T01:17:00Z'), 90, now, grid)).toBe('closed'); // 03:17
    expect(bookingTimeProblem(daily, at('2026-11-30T07:30:00Z'), 90, now, grid)).toBe('closed'); // 09:30, before opening
    expect(bookingTimeProblem(daily, at('2026-11-30T19:00:00Z'), 90, now, grid)).toBe('closed'); // 21:00 + 1.5 h > 22:00
  });

  it('refuses a day off', () => {
    const closedMonday = venue('Пн выходной, Вт–Вс 10:00–22:00');
    expect(bookingTimeProblem(closedMonday, at('2026-11-30T17:00:00Z'), 90, now, grid)).toBe('closed');
    expect(bookingTimeProblem(closedMonday, at('2026-12-01T17:00:00Z'), 90, now, grid)).toBeUndefined();
  });

  it('takes the after-midnight part of the previous evening', () => {
    const lateFriday = venue('Пн–Чт 10:00–23:00, Пт 10:00–02:00, Сб–Вс 12:00–23:00');
    // Sat 00:00 local = Fri 22:00Z: Friday's opening, until 02:00.
    expect(bookingTimeProblem(lateFriday, at('2026-12-04T22:00:00Z'), 90, now, grid)).toBeUndefined();
    expect(bookingTimeProblem(lateFriday, at('2026-12-04T23:00:00Z'), 90, now, grid)).toBe('closed'); // 01:00 + 1.5 h > 02:00
    // Sun 00:00 local: Saturday closes at 23:00.
    expect(bookingTimeProblem(lateFriday, at('2026-12-05T22:00:00Z'), 90, now, grid)).toBe('closed');
  });

  it('keeps starts on the venue step from opening; staff phone bookings may skip it', () => {
    const halfPast = venue('Пн–Вс 10:30–22:00', 60);
    expect(bookingTimeProblem(halfPast, at('2026-11-30T16:30:00Z'), 90, now, grid)).toBeUndefined(); // 18:30
    expect(bookingTimeProblem(halfPast, at('2026-11-30T17:00:00Z'), 90, now, grid)).toBe('off_grid'); // 19:00
    expect(bookingTimeProblem(daily, at('2026-11-30T17:17:00Z'), 90, now, grid)).toBe('off_grid'); // 19:17
    expect(bookingTimeProblem(daily, at('2026-11-30T17:00:30Z'), 90, now, grid)).toBe('off_grid'); // 19:00:30
    expect(bookingTimeProblem(daily, at('2026-11-30T17:17:00Z'), 90, now, { grid: false })).toBeUndefined();
  });
});

describe('per-venue booking window and notice (№39)', () => {
  const now = new Date('2026-11-30T06:00:00Z');
  it('the venue sets how far ahead and how soon', () => {
    const wide = { hoursText: 'Пн–Вс 10:00–22:00', bookingIntervalMin: 0, bookingHorizonDays: 30 };
    expect(bookingTimeProblem(wide, new Date('2026-12-20T17:00:00Z'), 90, now, { grid: true })).toBeUndefined();
    const strict = { hoursText: 'Пн–Вс 10:00–22:00', bookingIntervalMin: 0, minNoticeMin: 240 };
    expect(bookingTimeProblem(strict, new Date('2026-11-30T09:00:00Z'), 90, now, { grid: true })).toBe('too_soon');
    expect(bookingTimeProblem(strict, new Date('2026-11-30T10:00:00Z'), 90, now, { grid: true })).toBeUndefined();
  });
});

describe('party limits (№39)', () => {
  it('1 to every seat of the floor by default, else the venue limits', () => {
    expect(partyLimits({ totalSeats: 24 })).toEqual({ min: 1, max: 24 });
    expect(partyLimits({ totalSeats: 24, minPartySize: 2, maxPartySize: 10 })).toEqual({ min: 2, max: 10 });
  });
});
