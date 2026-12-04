import { describe, expect, it, vi } from 'vitest';
import type { Clock } from '../../core/time/time.js';
import { venueLocalTime } from '../../core/time/time.js';
import { CLOCK_AUTO_CLOSE_GRACE_MINUTES } from './domain/clock-rules.js';
import type { StaffTeamRepository } from './staff-team.repository.js';
import { StaffTeamService } from './staff-team.service.js';

/** autoCloseForgotten closes at planned end once end + grace has passed. */
describe('autoCloseForgotten end time', () => {
  it('records clocked_out_at at the planned shift end, not end + grace', async () => {
    const day = '2026-12-04';
    const end = venueLocalTime(2026, 12, 4, 18 * 60);
    const due = new Date(end.getTime() + CLOCK_AUTO_CLOSE_GRACE_MINUTES * 60_000);
    let now = due;
    const closeClockSession = vi.fn(async (_id: string, _staffId: string, patch: { clockedOutAt: string }) => ({
      id: 'e1',
      ...patch,
    }));
    const repo = {
      openClocksWithShift: async () => [
        {
          event: { id: 'e1', staffId: 's1', venueId: 'v1', shiftId: 'sh1', clockedOutAt: null },
          shift: { id: 'sh1', date: day, startTime: '10:00', endTime: '18:00' },
        },
      ],
      closeClockSession,
    } as unknown as StaffTeamRepository;
    const service = new StaffTeamService(
      repo,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { now: () => now } as Clock,
      { get: () => 'https://seatiko.test' } as never,
    );

    expect(await service.autoCloseForgotten()).toBe(1);
    expect(closeClockSession).toHaveBeenCalledWith('e1', 's1', {
      clockedOutAt: end.toISOString(),
      earlyLeave: false,
      autoClosed: true,
    });

    now = new Date(due.getTime() - 1);
    closeClockSession.mockClear();
    expect(await service.autoCloseForgotten({ staffId: 's1' })).toBe(0);
    expect(closeClockSession).not.toHaveBeenCalled();
  });
});
