// The venue's day for the cabinet overview (BACKEND_TASKS №35): bookings today and tomorrow, who is at
// the table, who is late or not marked, the next guest. Same states as the cabinet's booking panel.

const MINUTE = 60_000;

export type DayBooking = {
  id: string;
  guestName: string;
  guests: number;
  status: string;
  /** Epoch ms. */
  start: number;
  /** The booking's length in minutes (the venue's visit length when it has none). */
  durationMin: number;
  expectedArrival: number | null;
  seatedAt: number | null;
  tableNumbers: number[];
  hasPreorder: boolean;
};

export type DayTotals = { bookings: number; covers: number; cancelled: number; no_show: number; pending: number; preorders: number };

export type BookingLine = { id: string; guest_name: string; guests: number; reserved_for: string; table_numbers: number[]; expected_arrival?: string };

const CLOSED = ['CANCELLED', 'NO_SHOW'];

/** When the guest is due: the announced later arrival, else the booking time. */
const dueAt = (b: DayBooking) => (b.expectedArrival && b.expectedArrival > b.start ? b.expectedArrival : b.start);
const endsAt = (b: DayBooking) => dueAt(b) + b.durationMin * MINUTE;

export function totals(list: DayBooking[]): DayTotals {
  const live = list.filter((b) => !CLOSED.includes(b.status));
  return {
    bookings: live.length,
    covers: live.reduce((n, b) => n + b.guests, 0),
    cancelled: list.filter((b) => b.status === 'CANCELLED').length,
    no_show: list.filter((b) => b.status === 'NO_SHOW').length,
    pending: list.filter((b) => b.status === 'PENDING').length,
    preorders: live.filter((b) => b.hasPreorder).length,
  };
}

const line = (b: DayBooking): BookingLine => ({
  id: b.id,
  guest_name: b.guestName,
  guests: b.guests,
  reserved_for: new Date(b.start).toISOString(),
  table_numbers: b.tableNumbers,
  ...(b.expectedArrival ? { expected_arrival: new Date(b.expectedArrival).toISOString() } : {}),
});

/**
 * Today's floor at `now`: seated (sat down and the visit is not over), late (due, within the hold time),
 * not marked (the hold time passed, nobody seated or marked them), and the next guest still to come.
 */
export function floorNow(today: DayBooking[], now: number, holdMin: number) {
  const seated = today.filter((b) => b.status === 'CHECKED_IN' && b.seatedAt !== null && now < endsAt(b));
  // Expected and not at the table: confirmed, or "I'm coming" without sitting down yet.
  const expected = today.filter((b) => (b.status === 'CONFIRMED' || (b.status === 'CHECKED_IN' && b.seatedAt === null)) && now < endsAt(b));
  const late = expected.filter((b) => now >= dueAt(b) && now < dueAt(b) + holdMin * MINUTE);
  const notMarked = expected.filter((b) => now >= dueAt(b) + holdMin * MINUTE);
  const next = expected
    .concat(today.filter((b) => b.status === 'PENDING' && now < dueAt(b)))
    .filter((b) => dueAt(b) > now)
    .sort((a, b) => dueAt(a) - dueAt(b))[0];
  return {
    seated_now: { bookings: seated.length, guests: seated.reduce((n, b) => n + b.guests, 0) },
    late: late.map(line),
    not_marked: notMarked.map(line),
    ...(next ? { next_arrival: line(next) } : {}),
  };
}
