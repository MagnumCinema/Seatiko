import { shiftProblems, shiftSpan, strictMinutes } from './shift-rules.js';

// BACKEND_TASKS №30. "Now" is 1 Dec 2026, 12:00 in the venue.
const now = ['2026-12-01', 12 * 60] as const;
const at = (date: string, startTime: string, endTime: string) => ({ date, startTime, endTime });
const check = (c: ReturnType<typeof at>, others: Array<ReturnType<typeof at>> = []) => shiftProblems(c, others, ...now);

describe('server shift rules (№30)', () => {
  it('takes only HH:MM and rejects a zero-length shift', () => {
    expect(strictMinutes('09:05')).toBe(545);
    expect(strictMinutes('9:5')).toBeUndefined();
    expect(strictMinutes('24:00')).toBeUndefined();
    expect(check(at('2026-12-02', '9:5', '18:00'))).toEqual(['invalid_time']);
    expect(check(at('2026-12-02', '10:00', '10:00'))).toEqual(['zero_length']);
    expect(check(at('2026-02-30', '10:00', '18:00'))).toEqual(['invalid_time']);
  });

  it('refuses a shift that is already over, allows one still running', () => {
    expect(check(at('2026-11-30', '10:00', '18:00'))).toEqual(['ended']);
    expect(check(at('2026-12-01', '08:00', '11:00'))).toEqual(['ended']);
    expect(check(at('2026-12-01', '08:00', '14:00'))).toEqual([]);
    // Yesterday's night shift still running at noon? No: it ended at 06:00.
    expect(check(at('2026-11-30', '22:00', '06:00'))).toEqual(['ended']);
  });

  it('finds overlaps across midnight with the day before and after', () => {
    expect(shiftSpan('2026-12-10', '20:00', '02:00').end - shiftSpan('2026-12-10', '20:00', '02:00').start).toBe(360);
    expect(check(at('2026-12-11', '01:00', '05:00'), [at('2026-12-10', '20:00', '02:00')])).toEqual(['overlap']);
    expect(check(at('2026-12-10', '20:00', '02:00'), [at('2026-12-11', '01:00', '05:00')])).toEqual(['overlap']);
    expect(check(at('2026-12-11', '02:00', '05:00'), [at('2026-12-10', '20:00', '02:00')])).not.toContain('overlap');
  });

  it('warns about less than 11 hours of rest between working days, not within a split day', () => {
    expect(check(at('2026-12-11', '06:00', '14:00'), [at('2026-12-10', '14:00', '23:00')])).toEqual(['short_rest']);
    expect(check(at('2026-12-11', '10:00', '18:00'), [at('2026-12-10', '14:00', '23:00')])).toEqual([]);
    expect(check(at('2026-12-10', '18:00', '22:00'), [at('2026-12-10', '10:00', '14:00')])).toEqual([]);
  });
});
