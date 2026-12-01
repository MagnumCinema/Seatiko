import { type DayBooking, floorNow, totals } from './day-summary.js';

const MIN = 60_000;
const NOW = Date.parse('2026-12-01T16:00:00Z');

const b = (id: string, startOffsetMin: number, extra: Partial<DayBooking> = {}): DayBooking => ({
  id,
  guestName: `Гость ${id}`,
  guests: 2,
  status: 'CONFIRMED',
  start: NOW + startOffsetMin * MIN,
  durationMin: 90,
  expectedArrival: null,
  seatedAt: null,
  tableNumbers: [1],
  hasPreorder: false,
  ...extra,
});

describe('day summary (№35)', () => {
  it('counts bookings and covers without cancellations and no-shows', () => {
    const t = totals([b('a', 60, { guests: 4, hasPreorder: true }), b('b', 0, { status: 'CANCELLED' }), b('c', -60, { status: 'NO_SHOW' }), b('d', 30, { status: 'PENDING', guests: 6 })]);
    expect(t).toEqual({ bookings: 2, covers: 10, cancelled: 1, no_show: 1, pending: 1, preorders: 1 });
  });

  it('tells seated, late, not marked and the next guest apart', () => {
    const floor = floorNow(
      [
        b('seated', -30, { status: 'CHECKED_IN', seatedAt: NOW - 25 * MIN, guests: 3 }),
        b('done', -200, { status: 'CHECKED_IN', seatedAt: NOW - 190 * MIN }),
        b('late', -10),
        b('lost', -40),
        b('coming', -5, { status: 'CHECKED_IN', expectedArrival: NOW + 20 * MIN }),
        b('soon', 15),
        b('later', 120),
      ],
      NOW,
      15,
    );
    expect(floor.seated_now).toEqual({ bookings: 1, guests: 3 });
    expect(floor.late.map((x) => x.id)).toEqual(['late']);
    expect(floor.not_marked.map((x) => x.id)).toEqual(['lost']);
    // The 16:15 booking comes before the guest who announced 16:20.
    expect(floor.next_arrival?.id).toBe('soon');
  });

  it('a guest announced later is waited for until their own time plus the hold', () => {
    const floor = floorNow([b('coming', -30, { status: 'CHECKED_IN', expectedArrival: NOW - 10 * MIN })], NOW, 15);
    expect(floor.late.map((x) => x.id)).toEqual(['coming']);
  });
});
