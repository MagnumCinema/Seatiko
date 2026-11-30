import { CLEANING_MINUTES, liveState, walkInReleaseBy } from './table-state.repository.js';

const now = new Date('2026-11-30T17:00:00Z');
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();
const next = { id: 'r-next', reservedFor: '2026-11-30T19:00:00Z' };

describe('live table state (APP_LOGIC §6)', () => {
  it('a seated guest makes it OCCUPIED, whatever else is true', () => {
    const state = liveState({ session: { reservationId: 'r1', startedAt: minutesAgo(30) }, cleaningSince: minutesAgo(1), heldSince: minutesAgo(2), nextBooking: next }, now);
    expect(state).toMatchObject({ status: 'OCCUPIED', reservationId: 'r1', occupiedSince: minutesAgo(30), reservedFor: null, cleaningSince: null });
  });

  it('CLEANING lasts CLEANING_MINUTES, then the table shows its due booking', () => {
    const soon = { id: 'r-soon', reservedFor: '2026-11-30T17:10:00Z' };
    expect(liveState({ cleaningSince: minutesAgo(CLEANING_MINUTES - 1), nextBooking: soon, releaseBeforeMin: 15 }, now).status).toBe('CLEANING');
    expect(liveState({ cleaningSince: minutesAgo(CLEANING_MINUTES + 1), nextBooking: soon, releaseBeforeMin: 15 }, now)).toMatchObject({ status: 'RESERVED', reservationId: 'r-soon', cleaningSince: null });
  });

  it('a waitlist guest called to the table holds it without a booking', () => {
    expect(liveState({ cleaningSince: null, heldSince: minutesAgo(3), nextBooking: next }, now)).toMatchObject({ status: 'RESERVED', reservationId: null });
  });

  it('a booking reserves the table only from release_before_min before it (BACKEND_TASKS №43)', () => {
    // 19:00 booking, now 17:00: walk-ins may still sit.
    expect(liveState({ cleaningSince: null, nextBooking: next, releaseBeforeMin: 15 }, now).status).toBe('FREE');
    const at1830 = new Date('2026-11-30T18:45:00Z');
    expect(liveState({ cleaningSince: null, nextBooking: next, releaseBeforeMin: 15 }, at1830)).toMatchObject({ status: 'RESERVED', reservationId: 'r-next', reservedFor: next.reservedFor });
    expect(liveState({ cleaningSince: null }, now)).toEqual({ status: 'FREE', occupiedSince: null, reservedFor: null, reservationId: null, cleaningSince: null });
  });

  it('a walk-in leaves release_before_min before the booking, later when its guest announced a late arrival', () => {
    expect(walkInReleaseBy(next, 15)).toEqual(new Date('2026-11-30T18:45:00Z'));
    expect(walkInReleaseBy({ ...next, expectedArrival: '2026-11-30T19:20:00Z' }, 15)).toEqual(new Date('2026-11-30T19:05:00Z'));
  });
});
