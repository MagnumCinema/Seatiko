import { parseOverviewPeriod, trend } from './overview-period.js';

// 2026-12-03 10:00 UTC = 12:00 in Chișinău (UTC+2 in winter).
const now = new Date('2026-12-03T10:00:00Z');

describe('admin overview period (BACKEND_TASKS №85)', () => {
  it('is absent without parameters', () => {
    expect(parseOverviewPeriod({}, now)).toBeNull();
  });

  it('takes the last N local days with today, and the same length before', () => {
    const p = parseOverviewPeriod({ period: '7d' }, now)!;
    expect(p).toMatchObject({ preset: '7d', from: '2026-11-27', to: '2026-12-03', days: 7 });
    expect(p.start.toISOString()).toBe('2026-11-26T22:00:00.000Z');
    expect(p.until.toISOString()).toBe('2026-12-03T22:00:00.000Z');
    expect(p.previous).toMatchObject({ from: '2026-11-20', to: '2026-11-26' });
    expect(p.previous.until).toEqual(p.start);
    expect(p.previous.start.toISOString()).toBe('2026-11-19T22:00:00.000Z');
  });

  it('takes from/to days, both included, across a DST change', () => {
    const p = parseOverviewPeriod({ from: '2026-10-20', to: '2026-10-29' }, now)!;
    expect(p).toMatchObject({ preset: 'custom', days: 10, previous: { from: '2026-10-10', to: '2026-10-19' } });
    // Summer time (UTC+3) at the start, winter time (UTC+2) after 25 October.
    expect(p.start.toISOString()).toBe('2026-10-19T21:00:00.000Z');
    expect(p.until.toISOString()).toBe('2026-10-29T22:00:00.000Z');
  });

  it('refuses bad periods', () => {
    expect(() => parseOverviewPeriod({ period: '14d' }, now)).toThrow('invalid_period');
    expect(() => parseOverviewPeriod({ period: '7d', from: '2026-11-01' }, now)).toThrow('invalid_period');
    expect(() => parseOverviewPeriod({ to: '2026-11-01' }, now)).toThrow('invalid_from');
    expect(() => parseOverviewPeriod({ from: '2026-02-30' }, now)).toThrow('invalid_from');
    expect(() => parseOverviewPeriod({ from: '2026-12-05', to: '2026-12-01' }, now)).toThrow('invalid_period');
    expect(() => parseOverviewPeriod({ from: '2020-01-01', to: '2026-12-01' }, now)).toThrow('invalid_period');
  });

  it('computes the change and the change in %', () => {
    expect(trend(150, 100)).toEqual({ value: 150, previous: 100, delta: 50, delta_pct: 50 });
    expect(trend(2, 3)).toEqual({ value: 2, previous: 3, delta: -1, delta_pct: -33.3 });
    expect(trend(4, 0)).toEqual({ value: 4, previous: 0, delta: 4, delta_pct: null });
  });
});
