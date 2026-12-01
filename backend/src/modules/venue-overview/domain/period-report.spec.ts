import { byDay, byHour, bySource, byWeekday, change, leadTime, outcomeOf, type ReportBooking, returningGuests, summarize, weekdayOf } from './period-report.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
// 1 Dec 2026, 18:00 in Chișinău (UTC+2).
const NOW = Date.parse('2026-12-01T16:00:00Z');

const b = (start: string, extra: Partial<ReportBooking> = {}): ReportBooking => ({
  userId: 'u1',
  start: Date.parse(start),
  status: 'CHECKED_IN',
  guests: 2,
  source: 'WEB',
  createdAt: Date.parse(start) - 24 * HOUR,
  ...extra,
});

describe('period report (№45)', () => {
  it('tells what became of a booking', () => {
    expect(outcomeOf(b('2026-12-01T10:00:00Z'), NOW, 15)).toBe('arrived');
    expect(outcomeOf(b('2026-12-01T18:00:00Z'), NOW, 15)).toBe('upcoming');
    expect(outcomeOf(b('2026-12-01T15:50:00Z', { status: 'CONFIRMED' }), NOW, 15)).toBe('upcoming');
    expect(outcomeOf(b('2026-12-01T15:30:00Z', { status: 'CONFIRMED' }), NOW, 15)).toBe('not_marked');
    expect(outcomeOf(b('2026-12-01T10:00:00Z', { status: 'NO_SHOW' }), NOW, 15)).toBe('no_show');
  });

  it('counts covers without cancellations and no-shows, and the no-show rate over visits already due', () => {
    const s = summarize(
      [
        b('2026-11-30T10:00:00Z', { guests: 4 }),
        b('2026-11-30T11:00:00Z', { status: 'NO_SHOW' }),
        b('2026-11-30T12:00:00Z', { status: 'CANCELLED' }),
        b('2026-12-01T18:00:00Z', { status: 'CONFIRMED', guests: 3 }),
      ],
      NOW,
      15,
    );
    expect(s).toMatchObject({ bookings: 4, covers: 7, parties: 2, arrived: 1, upcoming: 1, no_show: 1, cancelled: 1, cancel_rate: 0.25, no_show_rate: 0.5, avg_party: 3.5 });
  });

  it('spreads bookings over venue days, hours and weekdays', () => {
    const list = [b('2026-11-30T21:30:00Z'), b('2026-11-30T10:00:00Z', { guests: 3 })];
    // 23:30 Chișinău on 30 Nov is still 30 Nov; 21:30 UTC → hour 23.
    expect(byDay(list, ['2026-11-30', '2026-12-01'], NOW, 15).map((d) => [d.day, d.covers])).toEqual([
      ['2026-11-30', 5],
      ['2026-12-01', 0],
    ]);
    expect(byHour(list, NOW, 15)).toEqual([
      { hour: 12, covers: 3, bookings: 1 },
      { hour: 23, covers: 2, bookings: 1 },
    ]);
    expect(weekdayOf('2026-11-30')).toBe(1);
    expect(byWeekday(list, ['2026-11-30'], NOW, 15)[0]).toEqual({ weekday: 1, days: 1, covers: 5, average: 5 });
  });

  it('reads sources, lead time and returning guests', () => {
    const list = [b('2026-11-30T10:00:00Z', { source: 'IOS' }), b('2026-11-30T12:00:00Z', { source: 'WALK_IN', createdAt: Date.parse('2026-11-30T12:00:00Z') }), b('2026-11-30T14:00:00Z', { createdAt: Date.parse('2026-11-30T08:00:00Z') })];
    expect(bySource(list).map((s) => s.source)).toEqual(['APP', 'WALK_IN', 'WEB']);
    expect(leadTime(list)).toEqual({ median_hours: 15, same_day_share: 0.5 });
    const earlier = b('2026-10-01T10:00:00Z');
    expect(returningGuests([b('2026-11-30T10:00:00Z'), b('2026-11-30T10:00:00Z', { userId: 'u2' })], [earlier])).toEqual({ guests: 2, returning: 1 });
  });

  it('measures change against the period before', () => {
    expect(change(12, 10)).toBe(0.2);
    expect(change(5, 0)).toBeNull();
  });
});
