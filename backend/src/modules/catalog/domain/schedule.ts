// Public busy board of a venue (no guest data), ported from ListVenueSchedule in Go.
import { formatTime } from '../../../core/time/time.js';
import { type AvailabilityTable, estimatedFreeAt } from './availability.js';

const MIN = 60_000;

export type ScheduleReservation = {
  id: string;
  tableId: string;
  tableNumber: number;
  reservedFor: Date;
  expectedArrival: Date | null;
  /** Booking length in minutes (venue default already applied). */
  durationMin: number;
};

/**
 * A busy block of the board. An OCCUPIED one ends at the estimate of when the guests leave
 * (`estimated_free_at`, BACKEND_TASKS №62) or is open-ended (`ends_at: null`) when that cannot be told.
 */
export type ScheduleSlot = {
  id: string;
  table_id: string;
  table_number: number;
  starts_at: string;
  ends_at: string | null;
  kind: 'RESERVATION' | 'OCCUPIED';
  estimated_free_at?: string | null;
};

export function venueSchedule(reservations: ScheduleReservation[], tables: AvailabilityTable[], visitMin: number, now: Date, bufferMin = 0): ScheduleSlot[] {
  const visit = visitMin * MIN;
  const slots: Array<{ id: string; tableId: string; tableNumber: number; start: number; end: number | null; kind: ScheduleSlot['kind'] }> = [];

  for (const r of reservations) {
    const start = r.reservedFor.getTime();
    const from = r.expectedArrival && r.expectedArrival.getTime() > start ? r.expectedArrival.getTime() : start;
    // The turnover buffer keeps the table busy after the booking (BACKEND_TASKS №40).
    slots.push({ id: r.id, tableId: r.tableId, tableNumber: r.tableNumber, start, end: from + (r.durationMin + bufferMin) * MIN, kind: 'RESERVATION' });
  }
  // A reserved table whose booking record is gone still shows on the board.
  for (const t of tables) {
    if (t.status !== 'RESERVED' || !t.reservedFor) continue;
    const start = t.reservedFor.getTime();
    if (slots.some((s) => s.tableId === t.id && s.start === start)) continue;
    slots.push({ id: `res-${t.id}`, tableId: t.id, tableNumber: t.number, start, end: start + visit, kind: 'RESERVATION' });
  }
  // Guests seated right now: from when they sat down to the estimate of when they leave, cut at the
  // table's next booking; no estimate = no invented end (BACKEND_TASKS №62).
  for (const t of tables) {
    if (t.status !== 'OCCUPIED') continue;
    const start = t.occupiedSince ? t.occupiedSince.getTime() : now.getTime();
    const next = slots.filter((s) => s.tableId === t.id && s.kind === 'RESERVATION' && s.start > now.getTime()).sort((a, b) => a.start - b.start)[0];
    const free = estimatedFreeAt(t.occupiedSince, now, visit, next ? new Date(next.start) : null);
    const end = free ? free.getTime() : null;
    // A booking the guests are sitting at already is that booking's block.
    if (slots.some((s) => s.tableId === t.id && s.start <= now.getTime() && (s.end ?? 0) > now.getTime())) continue;
    slots.push({ id: `occ-${t.id}`, tableId: t.id, tableNumber: t.number, start, end, kind: 'OCCUPIED' });
  }

  return slots
    .sort((a, b) => a.start - b.start)
    .map((s) => ({
      id: s.id,
      table_id: s.tableId,
      table_number: s.tableNumber,
      starts_at: formatTime(new Date(s.start)),
      ends_at: s.end === null ? null : formatTime(new Date(s.end)),
      kind: s.kind,
      ...(s.kind === 'OCCUPIED' ? { estimated_free_at: s.end === null ? null : formatTime(new Date(s.end)) } : {}),
    }));
}
