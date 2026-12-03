import { estimatedFreeAt } from './availability.js';
import { venueSchedule } from './schedule.js';

const now = new Date('2026-12-03T12:00:00Z');
const min = (m: number) => new Date(now.getTime() + m * 60_000);
const VISIT = 90 * 60_000;
const table = (over: Record<string, unknown> = {}) => ({ id: 't1', venueId: 'v', number: 1, seats: 4, status: 'OCCUPIED', occupiedSince: min(-30), reservedFor: null, ...over });

describe('free-by estimate (BACKEND_TASKS №62)', () => {
  it('is the end of the visit, cut at the next booking', () => {
    expect(estimatedFreeAt(min(-30), now, VISIT)).toEqual(min(60));
    expect(estimatedFreeAt(min(-30), now, VISIT, min(40))).toEqual(min(40));
    // A booking already started does not cut it.
    expect(estimatedFreeAt(min(-30), now, VISIT, min(-5))).toEqual(min(60));
  });

  it('cannot be told without a seating time, after the visit or for a forgotten session', () => {
    expect(estimatedFreeAt(null, now, VISIT)).toBeNull();
    expect(estimatedFreeAt(min(-120), now, VISIT)).toBeNull();
    expect(estimatedFreeAt(min(-13 * 60), now, 14 * 3600_000)).toBeNull();
  });

  it('the board shows a seated table from when it was taken to the estimate, or open-ended', () => {
    const [slot] = venueSchedule([], [table()], 90, now);
    expect(slot).toMatchObject({ kind: 'OCCUPIED', starts_at: '2026-12-03T11:30:00Z', ends_at: '2026-12-03T13:00:00Z', estimated_free_at: '2026-12-03T13:00:00Z' });
    const [late] = venueSchedule([], [table({ occupiedSince: min(-200) })], 90, now);
    expect(late).toMatchObject({ starts_at: '2026-12-03T08:40:00Z', ends_at: null, estimated_free_at: null });
    const [unknown] = venueSchedule([], [table({ occupiedSince: null })], 90, now);
    expect(unknown).toMatchObject({ starts_at: '2026-12-03T12:00:00Z', ends_at: null });
  });

  it('a booking the guests sit at is shown as that booking; a later one cuts the estimate', () => {
    const booking = { id: 'r1', tableId: 't1', tableNumber: 1, reservedFor: min(-30), expectedArrival: null, durationMin: 120 };
    expect(venueSchedule([booking], [table()], 90, now).map((s) => s.kind)).toEqual(['RESERVATION']);
    const next = { ...booking, id: 'r2', reservedFor: min(45) };
    const slots = venueSchedule([next], [table()], 90, now);
    expect(slots.find((s) => s.kind === 'OCCUPIED')?.ends_at).toBe('2026-12-03T12:45:00Z');
  });
});
