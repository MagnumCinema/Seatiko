import { describe, expect, it } from 'vitest';
import { pickRecipients, workingNow } from './recipients.js';

const anna = { userId: 'u-anna', memberId: 'm-anna', onShift: false };
const ion = { userId: 'u-ion', memberId: 'm-ion', onShift: false };
const day = '2026-12-03';

describe('who gets a floor push', () => {
  it('works now by the manual flag or a running shift, overnight ones too', () => {
    expect(workingNow({ ...anna, onShift: true }, [], day, 600)).toBe(true);
    const shifts = [{ staffId: 'm-anna', date: day, startTime: '10:00', endTime: '18:00' }];
    expect(workingNow(anna, shifts, day, 9 * 60 + 59)).toBe(false);
    expect(workingNow(anna, shifts, day, 10 * 60)).toBe(true);
    expect(workingNow(anna, shifts, day, 18 * 60)).toBe(false);
    expect(workingNow(ion, shifts, day, 12 * 60)).toBe(false);
    // Yesterday 20:00–02:00 still runs at 01:00 today.
    expect(workingNow(anna, [{ staffId: 'm-anna', date: '2026-12-02', startTime: '20:00', endTime: '02:00' }], day, 60)).toBe(true);
  });

  it('those on shift with the right, else everyone with it; never who did it', () => {
    const shifts = [{ staffId: 'm-ion', date: day, startTime: '10:00', endTime: '18:00' }];
    expect(pickRecipients(['owner', 'u-anna', 'u-ion'], [anna, ion], shifts, day, 12 * 60)).toEqual(['u-ion']);
    // Ion is on shift but his role lacks the right: nobody capable works → all capable.
    expect(pickRecipients(['owner', 'u-anna'], [anna, ion], shifts, day, 12 * 60)).toEqual(['owner', 'u-anna']);
    expect(pickRecipients(['owner', 'u-anna'], [anna, ion], [], day, 12 * 60, 'owner')).toEqual(['u-anna']);
  });
});
