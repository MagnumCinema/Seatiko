// Staff clock-in / clock-out against the planned shift schedule (BACKEND_TASKS №44).

import { venueLocalTime } from '../../../core/time/time.js';
import { shiftHours, strictMinutes } from './shift-rules.js';

/** How early a person may clock in before the planned start. */
export const CLOCK_EARLY_MINUTES = 30;

/** How long after the planned end a forgotten clock-out is auto-closed. */
export const CLOCK_AUTO_CLOSE_GRACE_MINUTES = 30;

export type PlannedShift = { id: string; date: string; startTime: string; endTime: string };

export type ClockInFail = 'no_shift' | 'outside_window';
export type ClockInOk = { ok: true; shift: PlannedShift; late: boolean };
export type ClockInDecision = ClockInOk | { ok: false; reason: ClockInFail };

/** Venue-local start and end instants of a planned shift (end past midnight rolls over). */
export function shiftBounds(date: string, startTime: string, endTime: string): { start: Date; end: Date } | undefined {
  const startMin = strictMinutes(startTime);
  let endMin = strictMinutes(endTime);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  if (startMin === undefined || endMin === undefined || !m) return undefined;
  if (endMin <= startMin) endMin += 24 * 60;
  const y = Number(m[1]);
  const month = Number(m[2]);
  const d = Number(m[3]);
  return { start: venueLocalTime(y, month, d, startMin), end: venueLocalTime(y, month, d, endMin) };
}

/** Planned length in minutes (two decimals via hours × 60). */
export function plannedMinutes(shift: Pick<PlannedShift, 'startTime' | 'endTime'>): number {
  return Math.round(shiftHours(shift.startTime, shift.endTime) * 60);
}

/** Worked length in whole minutes between two instants. */
export function actualMinutes(clockInAt: Date, clockOutAt: Date): number {
  return Math.max(0, Math.round((clockOutAt.getTime() - clockInAt.getTime()) / 60_000));
}

/** True when the person clocks in after the planned start. */
export function isLate(shift: PlannedShift, at: Date): boolean {
  const bounds = shiftBounds(shift.date, shift.startTime, shift.endTime);
  return !!bounds && at.getTime() > bounds.start.getTime();
}

/** True when the person clocks out before the planned end. */
export function isEarlyLeave(shift: PlannedShift, at: Date): boolean {
  const bounds = shiftBounds(shift.date, shift.startTime, shift.endTime);
  return !!bounds && at.getTime() < bounds.end.getTime();
}

/** Instant when an open session becomes due for auto-close (planned end + grace). */
export function autoCloseAt(shift: PlannedShift): Date | undefined {
  const bounds = shiftBounds(shift.date, shift.startTime, shift.endTime);
  if (!bounds) return undefined;
  return new Date(bounds.end.getTime() + CLOCK_AUTO_CLOSE_GRACE_MINUTES * 60_000);
}

export function isAutoCloseDue(shift: PlannedShift, now: Date): boolean {
  const due = autoCloseAt(shift);
  return !!due && now.getTime() >= due.getTime();
}

/**
 * Pick the planned shift to clock into at `now`: inside [start − early, end).
 * Prefers the shift that started most recently among matches (split shifts).
 */
export function clockInDecision(shifts: PlannedShift[], now: Date): ClockInDecision {
  const eligible: Array<{ shift: PlannedShift; startMs: number }> = [];
  for (const shift of shifts) {
    const bounds = shiftBounds(shift.date, shift.startTime, shift.endTime);
    if (!bounds) continue;
    const openFrom = bounds.start.getTime() - CLOCK_EARLY_MINUTES * 60_000;
    const openUntil = bounds.end.getTime();
    const t = now.getTime();
    if (t >= openFrom && t < openUntil) eligible.push({ shift, startMs: bounds.start.getTime() });
  }
  if (!eligible.length) {
    return { ok: false, reason: shifts.length ? 'outside_window' : 'no_shift' };
  }
  eligible.sort((a, b) => b.startMs - a.startMs);
  const { shift } = eligible[0];
  return { ok: true, shift, late: isLate(shift, now) };
}
