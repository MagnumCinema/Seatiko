import type { OpeningHoursSpec } from '../../../database/schema/catalog.js';
import { hoursOnDate, hoursTextOf, normalizeOpeningHours, openingHoursProblem, previousDay } from './opening-hours.js';

const day = (open: string, close: string) => ({ open, close });
const week = (...days: Array<{ open: string; close: string } | null>): OpeningHoursSpec => ({ week: days, exceptions: [] });
const usual = week(null, day('10:00', '23:00'), day('10:00', '23:00'), day('10:00', '23:00'), day('10:00', '01:00'), day('10:00', '23:00'), day('10:00', '23:00'));

describe('structured opening hours (BACKEND_TASKS №32)', () => {
  it('builds hours_text the cabinet writes and the site reads', () => {
    expect(hoursTextOf(usual)).toBe('Пн выходной, Вт–Чт 10:00–23:00, Пт 10:00–01:00, Сб–Вс 10:00–23:00');
    expect(hoursTextOf(week(...Array(7).fill(day('00:00', '00:00'))))).toBe('круглосуточно');
    expect(hoursTextOf(week(day('09:00', '09:00'), ...Array(6).fill(null)))).toBe('Пн 00:00–24:00, Вт–Вс выходной');
  });

  it('refuses malformed hours', () => {
    expect(openingHoursProblem(usual)).toBeNull();
    expect(openingHoursProblem(week(...Array(7).fill(null)))).toBe('no_working_day');
    expect(openingHoursProblem({ week: [day('10:00', '22:00')], exceptions: [] })).toBe('invalid_hours');
    expect(openingHoursProblem(week(...Array(7).fill(day('24:00', '22:00'))))).toBe('invalid_hours');
    expect(openingHoursProblem({ ...usual, exceptions: [{ date: '2026-02-30', closed: true }] })).toBe('invalid_hours');
    expect(openingHoursProblem({ ...usual, exceptions: [{ date: '2026-12-31', closed: false }] })).toBe('invalid_hours');
    expect(openingHoursProblem({ ...usual, exceptions: [{ date: '2026-12-31', closed: true }, { date: '2026-12-31', closed: true }] })).toBe('invalid_hours');
  });

  it('a dated exception wins over its weekday; a late close runs past midnight', () => {
    const spec = normalizeOpeningHours({ ...usual, exceptions: [{ date: '2026-12-31', closed: false, open: '18:00', close: '04:00', note: ' НГ ' }, { date: '2026-12-08', closed: true }] });
    expect(spec.exceptions.map((e) => e.date)).toEqual(['2026-12-08', '2026-12-31']);
    const v = { hoursText: '', openingHours: spec };
    // 2026-12-07 is a Monday (closed), 2026-12-08 a Tuesday closed by exception, 2026-12-11 a Friday.
    expect(hoursOnDate(v, { year: 2026, month: 12, day: 7 })).toBeNull();
    expect(hoursOnDate(v, { year: 2026, month: 12, day: 8 })).toBeNull();
    expect(hoursOnDate(v, { year: 2026, month: 12, day: 9 })).toEqual({ openMin: 600, closeMin: 1380 });
    expect(hoursOnDate(v, { year: 2026, month: 12, day: 11 })).toEqual({ openMin: 600, closeMin: 1440 + 60 });
    expect(hoursOnDate(v, { year: 2026, month: 12, day: 31 })).toEqual({ openMin: 18 * 60, closeMin: 1440 + 240 });
  });

  it('without structured hours reads hours_text as before', () => {
    expect(hoursOnDate({ hoursText: 'Пн выходной, Вт–Вс 10:00–22:00', openingHours: null }, { year: 2026, month: 12, day: 7 })).toBeNull();
    expect(hoursOnDate({ hoursText: 'Пн–Вс 09:00–21:00' }, { year: 2026, month: 12, day: 7 })).toEqual({ openMin: 540, closeMin: 1260 });
    expect(previousDay({ year: 2026, month: 3, day: 1 })).toEqual({ year: 2026, month: 2, day: 28 });
  });
});
