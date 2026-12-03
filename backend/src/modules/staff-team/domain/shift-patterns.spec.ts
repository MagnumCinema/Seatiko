import { patternProblem, workDays, worksOn } from './shift-patterns.js';

const twoTwo = { kind: 'cycle', onDays: 2, offDays: 2, weekdays: [], startDate: '2026-12-01', endDate: '2026-12-10' };
const valid = { ...twoTwo, startTime: '09:00', endTime: '21:00', members: [{ staffId: 'a', phase: 0 }, { staffId: 'b', phase: 2 }] };

describe('shift series (BACKEND_TASKS №32)', () => {
  it('2/2 with two teams covers every day once', () => {
    expect(workDays(twoTwo, 0, '2026-12-01')).toEqual(['2026-12-01', '2026-12-02', '2026-12-05', '2026-12-06', '2026-12-09', '2026-12-10']);
    expect(workDays(twoTwo, 2, '2026-12-01')).toEqual(['2026-12-03', '2026-12-04', '2026-12-07', '2026-12-08']);
    // From a later day the cycle keeps its rhythm from the first day.
    expect(workDays(twoTwo, 0, '2026-12-06')).toEqual(['2026-12-06', '2026-12-09', '2026-12-10']);
    expect(worksOn(twoTwo, 0, '2026-11-30')).toBe(false);
  });

  it('3/3 and weekdays', () => {
    const threeThree = { ...twoTwo, onDays: 3, offDays: 3 };
    expect(workDays(threeThree, 1, '2026-12-01')).toEqual(['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-08', '2026-12-09', '2026-12-10']);
    // 2026-12-01 is a Tuesday.
    const weekdays = { ...twoTwo, kind: 'weekdays', weekdays: [1, 3, 5] };
    expect(workDays(weekdays, 0, '2026-12-01')).toEqual(['2026-12-02', '2026-12-04', '2026-12-07', '2026-12-09']);
  });

  it('checks the series', () => {
    expect(patternProblem(valid)).toBeNull();
    expect(patternProblem({ ...valid, kind: 'rota' })).toBe('invalid_kind');
    expect(patternProblem({ ...valid, offDays: 0 })).toBe('invalid_cycle');
    expect(patternProblem({ ...valid, kind: 'weekdays', weekdays: [] })).toBe('invalid_weekdays');
    expect(patternProblem({ ...valid, kind: 'weekdays', weekdays: [8] })).toBe('invalid_weekdays');
    expect(patternProblem({ ...valid, endDate: '2026-11-30' })).toBe('invalid_range');
    expect(patternProblem({ ...valid, endDate: '2027-04-01' })).toBe('invalid_range');
    // Regenerated from a later day, a series may run longer than 92 days from its first day.
    expect(patternProblem({ ...valid, endDate: '2027-04-01' }, '2027-01-15')).toBeNull();
    expect(patternProblem({ ...valid, startTime: '09:00', endTime: '09:00' })).toBe('invalid_time');
    expect(patternProblem({ ...valid, members: [{ staffId: 'a', phase: 4 }] })).toBe('invalid_phase');
    expect(patternProblem({ ...valid, members: [] })).toBe('no_staff');
    expect(patternProblem({ ...valid, members: [{ staffId: 'a', phase: 0 }, { staffId: 'a', phase: 1 }] })).toBe('no_staff');
  });
});
