// Who on the team gets a floor push (BACKEND_TASKS №55): the people on shift now whose role may do
// the thing; when nobody with that right is on shift (no schedule kept), everyone with it and the owner.
import { shiftSpan } from '../../staff-team/domain/shift-rules.js';

export type Member = { userId: string; memberId: string; onShift: boolean };
export type Slot = { staffId: string; date: string; startTime: string; endTime: string };

/** A member works now: the manual "on shift" flag, or a shift (not declined) running at this venue minute. */
export function workingNow(m: Member, shifts: Slot[], nowDay: string, nowMinutes: number): boolean {
  if (m.onShift) return true;
  const now = shiftSpan(nowDay, '00:00', '00:01').start + nowMinutes;
  return shifts.some((s) => {
    if (s.staffId !== m.memberId) return false;
    const span = shiftSpan(s.date, s.startTime, s.endTime);
    return span.start <= now && now < span.end;
  });
}

/**
 * `capable` — accounts that may do it (owners and members with the right, VenueAccessService.usersWith).
 * Returns those on shift among them, else all of them; never `exclude` (who did it).
 */
export function pickRecipients(capable: string[], members: Member[], shifts: Slot[], nowDay: string, nowMinutes: number, exclude = ''): string[] {
  const allowed = new Set(capable);
  const working = members.filter((m) => allowed.has(m.userId) && workingNow(m, shifts, nowDay, nowMinutes)).map((m) => m.userId);
  const chosen = working.length ? working : capable;
  return [...new Set(chosen)].filter((id) => id && id !== exclude);
}
