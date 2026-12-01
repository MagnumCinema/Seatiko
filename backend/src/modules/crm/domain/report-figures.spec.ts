import type { VenueReport } from '../../venue-overview/venue-overview.js';
import { companyFigures, monthPayload, monthPeriods, percent, sourceLine } from './report-figures.js';

// TWENTY_PLAN T2: the CRM reads the same report as the cabinet's "Отчёты".
const report = (over: Partial<Record<string, unknown>> = {}) =>
  ({
    summary: { bookings: 40, covers: 110, parties: 30, arrived: 28, upcoming: 5, no_show: 3, cancelled: 4, cancel_rate: 0.1, no_show_rate: 0.0968, avg_party: 3.67 },
    changes: { bookings: 0.25, covers: 0.1 },
    by_day: [
      { day: '2026-12-01', bookings: 6, covers: 15 },
      { day: '2026-12-02', bookings: 4, covers: 11 },
    ],
    by_source: [
      { source: 'APP', count: 10, share: 0.25 },
      { source: 'WEB', count: 26, share: 0.65 },
      { source: 'WALK_IN', count: 4, share: 0.1 },
    ],
    lead_time: { median_hours: 26.5, same_day_share: 0.2 },
    returning_guests: { guests: 20, returning: 5 },
    revenue: { total: 31200, orders: 52, avg_check_per_guest: 312, revenue_per_labor_hour: 140, change: -0.125 },
    team: { hours: 222.5 },
    ...over,
  }) as unknown as VenueReport;

describe('restaurant figures for the CRM (T2)', () => {
  it('turns shares into percents with one decimal', () => {
    expect(percent(0.0968)).toBe(9.7);
    expect(percent(-0.125)).toBe(-12.5);
    expect(percent(null)).toBeNull();
  });

  it('lists booking sources by share in Russian', () => {
    expect(sourceLine(report().by_source)).toBe('Сайт 65% · Приложение 25% · Без брони 10%');
  });

  it('fills the company fields from the 30-day and today–tomorrow reports', () => {
    expect(companyFigures(report(), report())).toEqual({
      reservations30d: 40,
      guests30d: 110,
      noShowRate30d: 9.7,
      cancelRate30d: 10,
      avgParty30d: 3.67,
      returningGuests30d: 25,
      bookingsChange30d: 25,
      orders30d: 52,
      revenue30dMdl: 31200,
      revenueChange30d: -12.5,
      avgCheckPerGuestMdl: 312,
      staffHours30d: 222.5,
      revenuePerStaffHourMdl: 140,
      bookingSources30d: 'Сайт 65% · Приложение 25% · Без брони 10%',
      leadTimeMedianHours: 26.5,
      sameDayShare30d: 20,
      bookingsToday: 6,
      guestsToday: 15,
      bookingsTomorrow: 4,
      guestsTomorrow: 11,
    });
  });

  it('leaves rates empty when there is nothing to count', () => {
    const quiet = companyFigures(report({ lead_time: null, returning_guests: { guests: 0, returning: 0 }, by_day: [] }), report({ by_day: [] }));
    expect(quiet).toMatchObject({ leadTimeMedianHours: null, sameDayShare30d: null, returningGuests30d: null, bookingsToday: 0, guestsTomorrow: 0 });
  });

  it('covers the last 12 calendar months, oldest first, across the new year', () => {
    const months = monthPeriods('2026-12-01');
    expect(months).toHaveLength(12);
    expect(months[0]).toEqual({ key: '2026-01', from: '2026-01-01', to: '2026-01-31' });
    expect(months[1].to).toBe('2026-02-28');
    expect(months[11]).toEqual({ key: '2026-12', from: '2026-12-01', to: '2026-12-31' });
    expect(monthPeriods('2027-02-15', 3).map((m) => m.key)).toEqual(['2026-12', '2027-01', '2027-02']);
  });

  it('builds a restaurant month record', () => {
    expect(monthPayload(report(), { key: '2026-11', from: '2026-11-01' }, 'Beer Point')).toEqual({
      name: 'Beer Point · 2026-11',
      month: '2026-11-01',
      bookings: 40,
      guests: 110,
      noShows: 3,
      cancellations: 4,
      noShowRate: 9.7,
      revenueMdl: 31200,
      orders: 52,
      avgCheckPerGuestMdl: 312,
      staffHours: 222.5,
      revenuePerStaffHourMdl: 140,
    });
  });
});
