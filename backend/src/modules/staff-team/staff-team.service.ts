import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { badRequest, conflict, forbidden, notFound, pgCode } from '../../core/errors/domain-error.js';
import { Clock, formatDbTime, venueLocalParts } from '../../core/time/time.js';
import { VenueActivityService } from '../venue-activity/venue-activity.js';
import { VenueAccessService } from '../venue-access/venue-access.service.js';
import type { ActivityChange } from '../../database/schema/index.js';
import { type RoleLabel, VenueRolesService } from '../venue-roles/venue-roles.service.js';
import { addDays, dayDiff, SHIFT_RESPONSES, shiftMinutes, shiftsOverlap, validDate } from './domain/shift-rules.js';
import { type MemberRow, type ShiftRow, StaffTeamRepository } from './staff-team.repository.js';

export type ShiftInput = { staff_id?: string; date?: string; start_time?: string; end_time?: string; note?: string };
export type BatchInput = { staff_ids?: string[]; dates?: string[]; start_time?: string; end_time?: string; note?: string };

const presentMember = (m: MemberRow, displayName?: string | null) => {
  const name = m.name || (m.userId && displayName) || '';
  return {
    id: m.id,
    venue_id: m.venueId,
    ...(m.userId ? { user_id: m.userId } : {}),
    ...(name ? { name } : {}),
    email: m.email,
    role: m.role,
    status: m.status,
    on_shift: m.onShift,
    ...(m.phone ? { phone: m.phone } : {}),
    created_at: formatDbTime(m.createdAt),
  };
};

type Labels = Map<string, RoleLabel>;

/** A shift with its role label: role_name is the owner's custom name ('' = translated preset name). */
const presentShift = (s: ShiftRow, labels?: Labels) => {
  const label = labels?.get(`${s.venueId}\u0000${s.role}`);
  return {
  id: s.id,
  venue_id: s.venueId,
  staff_id: s.staffId,
  staff_name: s.staffName,
  role: s.role,
  role_name: label?.name ?? '',
  role_color: label?.color ?? VenueRolesService.fallbackColor(s.role),
  date: s.date,
  start_time: s.startTime,
  end_time: s.endTime,
  status: s.status,
  ...(s.note ? { note: s.note } : {}),
  ...(s.reason ? { reason: s.reason } : {}),
  created_at: formatDbTime(s.createdAt),
  updated_at: formatDbTime(s.updatedAt),
  };
};

/** Venue team (invites, on-shift flag) and the work schedule. */

/** A shift as one readable line for the journal: "Ion Popescu · 2026-12-02 09:00–17:00". */
const shiftLabel = (s: { staffName: string; date: string; startTime: string; endTime: string }) => `${s.staffName} · ${s.date} ${s.startTime}–${s.endTime}`;
@Injectable()
export class StaffTeamService {
  constructor(
    private readonly repo: StaffTeamRepository,
    private readonly access: VenueAccessService,
    private readonly roles: VenueRolesService,
    private readonly journal: VenueActivityService,
    private readonly clock: Clock,
  ) {}

  /** A journal entry about a team member or shift (BACKEND_TASKS №33). */
  private log(venueId: string, actorId: string, action: string, target: { type: 'staff' | 'shift'; id: string; label: string }, extra: { changes?: ActivityChange[]; note?: string } = {}) {
    return this.journal.log({ venueId, actorId, action, target, ...extra });
  }

  /** Shifts presented with role names and colours of their venues. */
  private async presentShifts(rows: ShiftRow[]) {
    const labels = await this.roles.labels(rows.map((s) => s.venueId));
    return rows.map((s) => presentShift(s, labels));
  }

  private async presentOne(row: ShiftRow) {
    return (await this.presentShifts([row]))[0];
  }

  private now() {
    return this.clock.now().toISOString();
  }

  /** An existing account joins at once (and becomes staff); a new email gets an invite to accept after sign-up. */
  async invite(ownerId: string, id: string, email: string, name = '', role = '') {
    const standing = await this.access.requireStanding(ownerId, id, 'venue.staff_manage');
    const venueId = standing.venueId;
    const addr = email.trim().toLowerCase();
    if (!addr) throw badRequest('bad_request');
    const roleKey = await this.roles.resolveKey(venueId, role);
    await this.roles.checkGrant(standing, roleKey);
    // One membership per e-mail: a second invite would make one person two in the schedule (№44).
    const existing = await this.repo.memberByEmail(venueId, addr);
    if (existing) throw conflict('already_member', { staff_id: existing.id, status: existing.status });
    const user = await this.repo.userByEmail(addr);
    const member = await this.repo
      .insertMember({
      id: randomUUID(),
      venueId,
      userId: user?.id ?? '',
      name: name.trim() || user?.displayName || '',
      email: addr,
      role: roleKey,
      status: user ? 'ACTIVE' : 'INVITED',
      onShift: false,
      createdAt: this.now(),
    })
      .catch((error: unknown) => {
        if (pgCode(error) === '23505') throw conflict('already_member');
        throw error;
      });
    if (user) await this.repo.makeStaff(user.id, this.now());
    await this.log(venueId, ownerId, 'STAFF_INVITED', { type: 'staff', id: member.id, label: member.name || addr }, { changes: [{ field: 'role', before: null, after: roleKey }] });
    return presentMember(member);
  }

  async team(ownerId: string, id: string) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.staff_manage', 'venue.shifts_manage');
    const order = new Map((await this.roles.ensure(venueId)).map((r) => [r.key, r.position]));
    const pos = (key: string) => order.get(key) ?? Number.MAX_SAFE_INTEGER;
    return (await this.repo.team(venueId))
      .map(({ m, displayName }) => presentMember(m, displayName))
      .sort((a, b) => pos(a.role) - pos(b.role) || a.role.localeCompare(b.role) || (a.name ?? '').localeCompare(b.name ?? '') || a.id.localeCompare(b.id));
  }

  private async teamMember(venueId: string, staffId: string): Promise<MemberRow> {
    const m = await this.repo.member(staffId);
    if (!m || m.venueId !== venueId) throw notFound('not_found');
    return m;
  }

  private venueToday(): string {
    const p = venueLocalParts(this.clock.now());
    return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
  }

  /** Removes a member with their shifts from today on (unless kept), in one transaction (№44). */
  async remove(ownerId: string, id: string, staffId: string, futureShifts: 'delete' | 'keep' = 'delete') {
    const standing = await this.access.requireStanding(ownerId, id, 'venue.staff_manage');
    const venueId = standing.venueId;
    const m = await this.teamMember(venueId, staffId);
    await this.roles.checkGrant(standing, m.role);
    const { deletedShifts } = await this.repo.retire(staffId, 'delete', this.venueToday(), futureShifts === 'delete');
    await this.log(venueId, ownerId, 'STAFF_REMOVED', { type: 'staff', id: staffId, label: m.name || m.email }, deletedShifts ? { note: String(deletedShifts) } : {});
    return { ok: true, deleted_shifts: deletedShifts };
  }

  /** No access to /staff and no new shifts; history and past shifts stay (№44). */
  async deactivate(ownerId: string, id: string, staffId: string, futureShifts: 'delete' | 'keep' = 'delete') {
    const standing = await this.access.requireStanding(ownerId, id, 'venue.staff_manage');
    const venueId = standing.venueId;
    const m = await this.teamMember(venueId, staffId);
    await this.roles.checkGrant(standing, m.role);
    if (m.status === 'REVOKED') throw conflict('already_inactive');
    const { member, deletedShifts } = await this.repo.retire(staffId, 'deactivate', this.venueToday(), futureShifts === 'delete');
    await this.log(venueId, ownerId, 'STAFF_DEACTIVATED', { type: 'staff', id: staffId, label: m.name || m.email }, { changes: [{ field: 'status', before: m.status, after: 'REVOKED' }], ...(deletedShifts ? { note: String(deletedShifts) } : {}) });
    return { staff: presentMember(member!), deleted_shifts: deletedShifts };
  }

  async reactivate(ownerId: string, id: string, staffId: string) {
    const standing = await this.access.requireStanding(ownerId, id, 'venue.staff_manage');
    const venueId = standing.venueId;
    const m = await this.teamMember(venueId, staffId);
    await this.roles.checkGrant(standing, m.role);
    if (m.status !== 'REVOKED') throw conflict('not_inactive');
    const status = m.userId ? 'ACTIVE' : 'INVITED';
    const updated = await this.repo.updateMember(staffId, { status });
    await this.log(venueId, ownerId, 'STAFF_REACTIVATED', { type: 'staff', id: staffId, label: m.name || m.email }, { changes: [{ field: 'status', before: 'REVOKED', after: status }] });
    return presentMember(updated);
  }

  /** Name and work phone of a member (the role has its own checks in assignRole). */
  async updateDetails(ownerId: string, id: string, staffId: string, patch: { name?: string; phone?: string }) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.staff_manage');
    const m = await this.teamMember(venueId, staffId);
    const next = { name: patch.name?.trim() ?? m.name, phone: patch.phone?.trim() ?? m.phone };
    const changes = (['name', 'phone'] as const).filter((k) => next[k] !== m[k]).map((k) => ({ field: k, before: m[k] || null, after: next[k] || null }));
    if (!changes.length) return presentMember(m);
    const updated = await this.repo.updateMember(staffId, next);
    await this.log(venueId, ownerId, 'STAFF_UPDATED', { type: 'staff', id: staffId, label: next.name || m.email }, { changes });
    return presentMember(updated);
  }

  /** Gives a team member another venue role; their upcoming shifts follow. */
  async assignRole(ownerId: string, id: string, staffId: string, role: string) {
    const standing = await this.access.requireStanding(ownerId, id, 'venue.staff_manage');
    const venueId = standing.venueId;
    const m = await this.teamMember(venueId, staffId);
    if (!role.trim()) throw badRequest('unknown_role');
    const key = await this.roles.resolveKey(venueId, role);
    await this.roles.checkGrant(standing, m.role);
    await this.roles.checkGrant(standing, key);
    const updated = await this.repo.updateMember(staffId, { role: key });
    await this.repo.setUpcomingShiftsRole(staffId, key, this.clock.now().toISOString().slice(0, 10));
    if (m.role !== key) await this.log(venueId, ownerId, 'STAFF_ROLE_CHANGED', { type: 'staff', id: staffId, label: m.name || m.email }, { changes: [{ field: 'role', before: m.role, after: key }] });
    return presentMember(updated);
  }

  /** Sets "on shift" (or flips it without a value). */
  async toggleShift(ownerId: string, id: string, staffId: string, onShift?: boolean) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.staff_manage');
    const m = await this.teamMember(venueId, staffId);
    return presentMember(await this.repo.updateMember(staffId, { onShift: onShift ?? !m.onShift }));
  }

  /** The invited person (same email) accepts after signing up. */
  async accept(userId: string, inviteId: string) {
    const user = await this.repo.user(userId);
    const m = await this.repo.member(inviteId);
    if (!user || !m) throw notFound('not_found');
    if (m.status !== 'INVITED' && m.status !== 'ACTIVE') throw conflict('conflict');
    if (m.email && m.email.toLowerCase() !== user.email.toLowerCase()) throw forbidden();
    const updated = await this.repo.updateMember(inviteId, { userId, status: 'ACTIVE' });
    await this.repo.makeStaff(userId, this.now());
    if (m.status !== 'ACTIVE') await this.log(m.venueId, userId, 'STAFF_JOINED', { type: 'staff', id: m.id, label: m.name || m.email }, { changes: [{ field: 'status', before: m.status, after: 'ACTIVE' }] });
    return presentMember(updated);
  }

  private async overlaps(venueId: string, staffId: string, date: string, start: string, end: string, exceptId = '') {
    return (await this.repo.activeShiftsOn(venueId, staffId, date, exceptId)).some((s) => shiftsOverlap(start, end, s.startTime, s.endTime));
  }

  private shiftRow(venueId: string, m: MemberRow, date: string, start: string, end: string, note: string) {
    const now = this.now();
    return {
      id: randomUUID(),
      venueId,
      staffId: m.id,
      staffName: m.name || m.email,
      role: m.role || 'waiter',
      date,
      startTime: start,
      endTime: end,
      status: 'PENDING',
      note: note.trim(),
      createdAt: now,
      updatedAt: now,
    };
  }

  async createShift(ownerId: string, id: string, input: ShiftInput) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.shifts_manage');
    const m = await this.repo.member((input.staff_id ?? '').trim());
    if (!m || m.venueId !== venueId) throw badRequest('bad_request');
    if (m.status === 'REVOKED') throw conflict('staff_inactive');
    const date = (input.date ?? '').trim();
    const start = (input.start_time ?? '').trim();
    const end = (input.end_time ?? '').trim();
    if (!validDate(date) || shiftMinutes(start) === undefined || shiftMinutes(end) === undefined) throw badRequest('bad_request');
    if (await this.overlaps(venueId, m.id, date, start, end)) throw conflict('conflict');
    const shift = await this.repo.insertShift(this.shiftRow(venueId, m, date, start, end, input.note ?? ''));
    await this.log(venueId, ownerId, 'SHIFT_CREATED', { type: 'shift', id: shift.id, label: shiftLabel(shift) });
    return this.presentOne(shift);
  }

  /** Same hours for several people and days; overlapping ones are skipped (409 when all are). */
  async batch(ownerId: string, id: string, input: BatchInput) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.shifts_manage');
    const start = (input.start_time ?? '').trim();
    const end = (input.end_time ?? '').trim();
    if (shiftMinutes(start) === undefined || shiftMinutes(end) === undefined || !input.staff_ids?.length || !input.dates?.length) throw badRequest('bad_request');
    const created: ShiftRow[] = [];
    let skipped = 0;
    for (const staffId of input.staff_ids) {
      const m = await this.repo.member(staffId.trim());
      if (!m || m.venueId !== venueId || m.status === 'REVOKED') continue;
      for (const raw of input.dates) {
        const date = raw.trim();
        if (!validDate(date)) continue;
        if (await this.overlaps(venueId, m.id, date, start, end)) {
          skipped++;
          continue;
        }
        created.push(await this.repo.insertShift(this.shiftRow(venueId, m, date, start, end, input.note ?? '')));
      }
    }
    if (!created.length && skipped) throw conflict('conflict');
    if (created.length) await this.log(venueId, ownerId, 'SHIFTS_CREATED', { type: 'shift', id: '', label: `${created.length} · ${start}–${end}` }, { note: skipped ? `skipped ${skipped}` : '' });
    return this.presentShifts(created);
  }

  /** Copies the 7 days from the source date to the week from the target date (declined shifts left out). */
  async copyWeek(ownerId: string, id: string, source: string, target: string) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.shifts_manage');
    if (!validDate(source) || !validDate(target)) throw badRequest('bad_request');
    const created: ShiftRow[] = [];
    let skipped = 0;
    for (const s of await this.repo.shiftsOf(venueId)) {
      const diff = dayDiff(source, s.date);
      if (s.status === 'DECLINED' || !validDate(s.date) || diff < 0 || diff > 6) continue;
      const m = await this.repo.member(s.staffId);
      if (!m || m.venueId !== venueId || m.status === 'REVOKED') continue;
      const date = addDays(target, diff);
      if (await this.overlaps(venueId, m.id, date, s.startTime, s.endTime)) {
        skipped++;
        continue;
      }
      created.push(await this.repo.insertShift({ ...this.shiftRow(venueId, m, date, s.startTime, s.endTime, s.note), role: m.role || s.role }));
    }
    if (!created.length && skipped) throw conflict('conflict');
    if (created.length) await this.log(venueId, ownerId, 'SHIFTS_COPIED', { type: 'shift', id: '', label: `${source} → ${target} · ${created.length}` }, { note: skipped ? `skipped ${skipped}` : '' });
    return { shifts: await this.presentShifts(created), created_count: created.length, skipped_count: skipped };
  }

  /** The owner, admins and the venue's own team see its schedule; ?role=<role key> filters. */
  async shifts(userId: string, id: string, role?: string) {
    const standing = await this.access.standing(userId, id);
    if (!standing) throw forbidden();
    const venueId = standing.venueId;
    const filter = role && role !== 'all' ? role.trim() : undefined;
    return this.presentShifts(await this.repo.shiftsOf(venueId, filter));
  }

  async deleteShift(ownerId: string, id: string, shiftId: string) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.shifts_manage');
    const s = await this.repo.shift(shiftId);
    if (!s || s.venueId !== venueId) throw notFound('not_found');
    await this.repo.deleteShift(shiftId);
    await this.log(venueId, ownerId, 'SHIFT_DELETED', { type: 'shift', id: shiftId, label: shiftLabel(s) });
    return { ok: true };
  }

  /** Gives the shift to another team member; it waits for their confirmation again. */
  async swap(ownerId: string, id: string, shiftId: string, newStaffId: string) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.shifts_manage');
    const s = await this.repo.shift(shiftId);
    if (!s || s.venueId !== venueId) throw notFound('not_found');
    const m = await this.repo.member(newStaffId);
    if (!m || m.venueId !== venueId || m.id === s.staffId) throw badRequest('bad_request');
    if (m.status === 'REVOKED') throw conflict('staff_inactive');
    if (await this.overlaps(venueId, m.id, s.date, s.startTime, s.endTime, s.id)) throw conflict('conflict');
    const updated = await this.repo.updateShift(shiftId, { staffId: m.id, staffName: m.name || m.email, role: m.role || s.role, status: 'PENDING', reason: '', updatedAt: this.now() });
    await this.log(venueId, ownerId, 'SHIFT_REASSIGNED', { type: 'shift', id: shiftId, label: shiftLabel(s) }, { changes: [{ field: 'staff', before: s.staffName, after: updated.staffName }] });
    return this.presentOne(updated);
  }

  /** The staff member's own shifts across venues. */
  async myShifts(userId: string) {
    const user = await this.repo.user(userId);
    if (!user) throw notFound('not_found');
    const memberships = await this.repo.membershipsOf(user);
    return this.presentShifts(await this.repo.shiftsOfMembers(memberships.map((m) => m.id)));
  }

  /** Confirm, decline or ask for a swap: the assigned person, the owner or an admin. */
  async respond(userId: string, shiftId: string, response: string, reason = '') {
    const user = await this.repo.user(userId);
    if (!user) throw notFound('not_found');
    const status = response.trim().toUpperCase();
    if (!SHIFT_RESPONSES.includes(status)) throw badRequest('bad_request');
    const s = await this.repo.shift(shiftId);
    if (!s) throw notFound('not_found');
    const m = await this.repo.member(s.staffId);
    const assigned = Boolean(m && (m.userId === userId || m.email.toLowerCase() === user.email.toLowerCase()));
    if (!assigned) await this.access.requireCapability(userId, s.venueId, 'venue.shifts_manage');
    const updated = await this.repo.updateShift(shiftId, { status, ...(reason.trim() ? { reason: reason.trim() } : {}), updatedAt: this.now() });
    if (s.status !== status) await this.log(s.venueId, userId, 'SHIFT_RESPONDED', { type: 'shift', id: shiftId, label: shiftLabel(s) }, { changes: [{ field: 'status', before: s.status, after: status }], note: reason.trim() });
    return this.presentOne(updated);
  }
}
