import { describe, expect, it } from 'vitest';
import { DomainError } from '../../../core/errors/domain-error.js';
import { clockOf, cleanMinStaffing, findShortages, isoWeekday, ruleCoverage, storedMinStaffing, type CoverageShift } from './min-staffing.js';

const shift = (staffId: string, date: string, startTime: string, endTime: string, status = 'CONFIRMED'): CoverageShift => ({ staffId, date, startTime, endTime, status });
const reason = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof DomainError ? `${e.code}:${String((e.extra?.reason as string | undefined) ?? '')}` : String(e);
  }
  return 'no error';
};

describe('cleanMinStaffing', () => {
  it('sorts and dedupes days, keeps a window with both ends, keeps valid ids', () => {
    expect(cleanMinStaffing([{ id: 'r1', days: [6, 5, 5], from: '18:00', to: '23:00', min: 4 }, { days: [1, 2, 3, 4, 5, 6, 7], min: 1 }])).toEqual([
      { id: 'r1', days: [5, 6], from: '18:00', to: '23:00', min: 4 },
      { id: expect.stringMatching(/^r[0-9a-f]{8}$/), days: [1, 2, 3, 4, 5, 6, 7], min: 1 },
    ]);
  });

  it('allows a window past midnight and an empty list', () => {
    expect(cleanMinStaffing([{ id: 'n', days: [5], from: '22:00', to: '02:00', min: 2 }])[0]).toMatchObject({ from: '22:00', to: '02:00' });
    expect(cleanMinStaffing([])).toEqual([]);
  });

  it('gives a repeated id a new one', () => {
    const [a, b] = cleanMinStaffing([{ id: 'x', days: [1], min: 1 }, { id: 'x', days: [2], min: 1 }]);
    expect(a.id).toBe('x');
    expect(b.id).not.toBe('x');
  });

  it('rejects what the planner could not show', () => {
    expect(reason(() => cleanMinStaffing([{ days: [], min: 1 }]))).toBe('invalid_min_staffing:days');
    expect(reason(() => cleanMinStaffing([{ days: [0, 8], min: 1 }]))).toBe('invalid_min_staffing:days');
    expect(reason(() => cleanMinStaffing([{ days: [1], min: 0 }]))).toBe('invalid_min_staffing:min');
    expect(reason(() => cleanMinStaffing([{ days: [1], min: 21 }]))).toBe('invalid_min_staffing:min');
    expect(reason(() => cleanMinStaffing([{ days: [1], from: '18:00', min: 1 }]))).toBe('invalid_min_staffing:window');
    expect(reason(() => cleanMinStaffing([{ days: [1], from: '9:00', to: '12:00', min: 1 }]))).toBe('invalid_min_staffing:window');
    expect(reason(() => cleanMinStaffing([{ days: [1], from: '12:00', to: '12:00', min: 1 }]))).toBe('invalid_min_staffing:window');
    expect(reason(() => cleanMinStaffing(Array.from({ length: 7 }, () => ({ days: [1], min: 1 }))))).toBe('invalid_min_staffing:too_many_rules');
  });

  it('reads stored rules leniently', () => {
    expect(storedMinStaffing(null)).toEqual([]);
    expect(storedMinStaffing([{ id: 'ok', days: [1], min: 2 }, { days: [], min: 1 }, 'junk'])).toEqual([{ id: 'ok', days: [1], min: 2 }]);
  });
});

describe('ruleCoverage', () => {
  // 2026-12-04 is a Friday.
  const fri = '2026-12-04';

  it('ISO weekday', () => {
    expect(isoWeekday(fri)).toBe(5);
    expect(isoWeekday('2026-12-06')).toBe(7);
  });

  it('whole-day rule counts people with a counted shift that day', () => {
    const rule = { id: 'd', days: [5], min: 3 };
    const c = ruleCoverage(rule, fri, [shift('a', fri, '09:00', '17:00'), shift('a', fri, '18:00', '22:00'), shift('b', fri, '10:00', '18:00', 'PENDING'), shift('c', fri, '10:00', '18:00', 'DECLINED'), shift('d', fri, '10:00', '18:00', 'SWAP_REQUESTED')]);
    expect(c).toMatchObject({ need: 3, have: 2, short: true, gaps: [] });
  });

  it('window rule finds the lowest head count and the gaps', () => {
    const rule = { id: 'w', days: [5], from: '18:00', to: '23:30', min: 2 };
    const c = ruleCoverage(rule, fri, [shift('a', fri, '16:00', '23:30'), shift('b', fri, '17:00', '22:00')]);
    expect(c.have).toBe(1);
    expect(c.short).toBe(true);
    expect(c.gaps.map((g) => [clockOf(g.from), clockOf(g.to), g.have])).toEqual([['22:00', '23:30', 1]]);
  });

  it('a window past midnight counts the next day shifts and night shifts of the day before', () => {
    const rule = { id: 'n', days: [5], from: '22:00', to: '02:00', min: 1 };
    const covered = ruleCoverage(rule, fri, [shift('a', fri, '20:00', '00:00'), shift('b', '2026-12-05', '00:00', '03:00')]);
    expect(covered).toMatchObject({ have: 1, short: false, gaps: [] });
    const gap = ruleCoverage(rule, fri, [shift('a', fri, '20:00', '01:00')]);
    expect(gap.gaps.map((g) => [clockOf(g.from), clockOf(g.to), g.have])).toEqual([['01:00', '02:00', 0]]);
  });

  it('no shifts: the whole window is a gap', () => {
    const c = ruleCoverage({ id: 'e', days: [5], from: '08:00', to: '12:00', min: 1 }, fri, []);
    expect(c).toMatchObject({ have: 0, short: true });
    expect(c.gaps).toEqual([{ from: 8 * 60, to: 12 * 60, have: 0 }]);
  });
});

describe('findShortages', () => {
  it('only rules of the weekday and only short ones', () => {
    const roles = [
      { key: 'waiter', rules: [{ id: 'all', days: [1, 2, 3, 4, 5, 6, 7], min: 1 }, { id: 'fri', days: [5], min: 2 }] },
      { key: 'cook', rules: [] },
    ];
    const shifts = [{ ...shift('a', '2026-12-04', '10:00', '18:00'), role: 'waiter' }, { ...shift('k', '2026-12-04', '10:00', '18:00'), role: 'cook' }];
    const out = findShortages(roles, shifts, ['2026-12-03', '2026-12-04']);
    expect(out.map((s) => [s.date, s.role, s.coverage.rule.id, s.coverage.have])).toEqual([
      ['2026-12-03', 'waiter', 'all', 0],
      ['2026-12-04', 'waiter', 'fri', 1],
    ]);
  });
});
