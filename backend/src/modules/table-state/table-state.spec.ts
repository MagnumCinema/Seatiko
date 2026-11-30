import { CLEANING_MINUTES, liveState } from './table-state.repository.js';

const now = new Date('2026-11-30T17:00:00Z');
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();
const next = { id: 'r-next', reservedFor: '2026-11-30T19:00:00Z' };

describe('live table state (APP_LOGIC §6)', () => {
  it('a seated guest makes it OCCUPIED, whatever else is true', () => {
    const state = liveState({ session: { reservationId: 'r1', startedAt: minutesAgo(30) }, cleaningSince: minutesAgo(1), heldSince: minutesAgo(2), nextBooking: next }, now);
    expect(state).toMatchObject({ status: 'OCCUPIED', reservationId: 'r1', occupiedSince: minutesAgo(30), reservedFor: null, cleaningSince: null });
  });

  it('CLEANING lasts CLEANING_MINUTES, then the table shows its next booking', () => {
    expect(liveState({ cleaningSince: minutesAgo(CLEANING_MINUTES - 1), nextBooking: next }, now).status).toBe('CLEANING');
    expect(liveState({ cleaningSince: minutesAgo(CLEANING_MINUTES + 1), nextBooking: next }, now)).toMatchObject({ status: 'RESERVED', reservationId: 'r-next', cleaningSince: null });
  });

  it('a waitlist guest called to the table holds it without a booking', () => {
    expect(liveState({ cleaningSince: null, heldSince: minutesAgo(3), nextBooking: next }, now)).toMatchObject({ status: 'RESERVED', reservationId: null });
  });

  it('otherwise the nearest booking still expecting its guest, else FREE', () => {
    expect(liveState({ cleaningSince: null, nextBooking: next }, now)).toMatchObject({ status: 'RESERVED', reservationId: 'r-next', reservedFor: next.reservedFor });
    expect(liveState({ cleaningSince: null }, now)).toEqual({ status: 'FREE', occupiedSince: null, reservedFor: null, reservationId: null, cleaningSince: null });
  });
});
