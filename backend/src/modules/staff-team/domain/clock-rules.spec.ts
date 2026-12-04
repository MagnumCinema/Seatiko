import { describe, expect, it } from 'vitest';
import { venueLocalTime } from '../../../core/time/time.js';
import {
  actualMinutes,
  autoCloseAt,
  CLOCK_AUTO_CLOSE_GRACE_MINUTES,
  CLOCK_EARLY_MINUTES,
  clockInDecision,
  isAutoCloseDue,
  isEarlyLeave,
  isLate,
  plannedMinutes,
  shiftBounds,
} from './clock-rules.js';

const day = '2026-12-04';
const shift = { id: 's1', date: day, startTime: '10:00', endTime: '18:00' };
const at = (h: number, m = 0) => venueLocalTime(2026, 12, 4, h * 60 + m);

describe('shiftBounds', () => {
  it('spans a day shift and one past midnight', () => {
    expect(shiftBounds(day, '10:00', '18:00')).toEqual({ start: at(10), end: at(18) });
    const overnight = shiftBounds(day, '22:00', '06:00')!;
    expect(overnight.start).toEqual(at(22));
    expect(overnight.end).toEqual(venueLocalTime(2026, 12, 5, 6 * 60));
  });
});

describe('clockInDecision', () => {
  it('allows 30 minutes early and flags late after start', () => {
    expect(clockInDecision([shift], at(9, CLOCK_EARLY_MINUTES))).toMatchObject({ ok: true, late: false });
    expect(clockInDecision([shift], at(9, CLOCK_EARLY_MINUTES - 1)).ok).toBe(false);
    expect(clockInDecision([shift], at(10, 1))).toMatchObject({ ok: true, late: true });
    expect(clockInDecision([shift], at(17, 59))).toMatchObject({ ok: true, late: true });
    expect(clockInDecision([shift], at(18)).ok).toBe(false);
  });

  it('returns no_shift or outside_window', () => {
    expect(clockInDecision([], at(10))).toEqual({ ok: false, reason: 'no_shift' });
    expect(clockInDecision([shift], at(8))).toEqual({ ok: false, reason: 'outside_window' });
  });

  it('picks the latest-started matching shift of a split day', () => {
    const morning = { id: 'am', date: day, startTime: '10:00', endTime: '14:00' };
    const evening = { id: 'pm', date: day, startTime: '18:00', endTime: '22:00' };
    expect(clockInDecision([morning, evening], at(18, 5))).toMatchObject({ ok: true, shift: { id: 'pm' }, late: true });
  });
});

describe('late / early / auto-close', () => {
  it('marks late and early leave against the plan', () => {
    expect(isLate(shift, at(10))).toBe(false);
    expect(isLate(shift, at(10, 1))).toBe(true);
    expect(isEarlyLeave(shift, at(17, 59))).toBe(true);
    expect(isEarlyLeave(shift, at(18))).toBe(false);
  });

  it('becomes due at end + grace (recorded close stays at planned end)', () => {
    const due = autoCloseAt(shift)!;
    expect(due).toEqual(at(18, CLOCK_AUTO_CLOSE_GRACE_MINUTES));
    expect(isAutoCloseDue(shift, at(18, CLOCK_AUTO_CLOSE_GRACE_MINUTES - 1))).toBe(false);
    expect(isAutoCloseDue(shift, at(18, CLOCK_AUTO_CLOSE_GRACE_MINUTES))).toBe(true);
    expect(shiftBounds(day, shift.startTime, shift.endTime)!.end).toEqual(at(18));
  });
});

describe('minutes', () => {
  it('computes planned and actual minutes', () => {
    expect(plannedMinutes(shift)).toBe(8 * 60);
    expect(actualMinutes(at(10, 5), at(17, 50))).toBe(7 * 60 + 45);
  });
});
