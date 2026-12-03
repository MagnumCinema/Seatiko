import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { badRequest, conflict, notFound } from '../../core/errors/domain-error.js';
import { Clock, formatDbTime } from '../../core/time/time.js';
import type { StaffingRule } from '../../database/schema/restaurant.js';
import { changesOf, VenueActivityService } from '../venue-activity/venue-activity.js';
import { assertGrantable, permissionsOrFallback, VenueAccessService, type VenueStanding } from '../venue-access/venue-access.service.js';
import {
  CO_OWNER_COLOR,
  CO_OWNER_ROLE,
  cleanPermissions,
  cleanRoleName,
  cleanStaffing,
  customRoleKey,
  deleteBlocker,
  initialRoles,
  isPresetKey,
  MAX_ROLES,
  missingPresetRoles,
  presetSeed,
  ROLE_COLORS,
  ROLE_PERMISSIONS,
  type RoleSeed,
  validColor,
} from './domain/role-presets.js';
import { type Db, type RoleRow, VenueRolesRepository } from './venue-roles.repository.js';

export type StaffingInput = Array<{ id?: string; days: number[]; from?: string | null; to?: string | null; min: number }>;
export type RoleInput = { name?: string; color?: string; in_schedule?: boolean; position?: number; permissions?: string[]; min_staffing?: StaffingInput };

export const presentRole = (r: RoleRow) => ({
  id: r.id,
  venue_id: r.venueId,
  key: r.key,
  name: r.name,
  color: r.color,
  in_schedule: r.inSchedule,
  position: r.position,
  is_system: r.isSystem,
  permissions: r.permissions,
  min_staffing: r.minStaffing,
  created_at: formatDbTime(r.createdAt),
});

/** Minimum staffing as one journal line: "1,2,3 09:00–15:00 ≥2; 5,6 ≥4". */
const staffingLine = (rules: StaffingRule[]) => rules.map((r) => `${r.days.join(',')}${r.from ? ` ${r.from}–${r.to}` : ''} ≥${r.min}`).join('; ');

/** How a role shows on a shift or a team member: custom name (or '' for the preset label) and colour. */
export type RoleLabel = { name: string; color: string };

/** Per-venue team roles: preset seeding, custom roles, assignment checks. */
@Injectable()
export class VenueRolesService {
  constructor(
    private readonly repo: VenueRolesRepository,
    private readonly access: VenueAccessService,
    private readonly clock: Clock,
    private readonly journal: VenueActivityService,
  ) {}

  private rows(venueId: string, seeds: RoleSeed[], startPosition: number, isSystem = (s: RoleSeed) => isPresetKey(s.key)) {
    const now = this.clock.now().toISOString();
    return seeds.map((s, i) => ({
      id: randomUUID(),
      venueId,
      key: s.key,
      // Legacy free-text keys keep their text as the name; preset ones are translated by the client.
      name: isPresetKey(s.key) ? '' : s.key,
      color: s.color,
      inSchedule: s.inSchedule,
      position: startPosition + i,
      isSystem: isSystem(s),
      permissions: s.permissions,
      minStaffing: [],
      createdAt: now,
    }));
  }

  /**
   * The venue's roles; a venue without any gets the preset of its type plus the
   * roles its team already uses (old waiter / cook members).
   */
  async ensure(venueId: string, db?: Db): Promise<RoleRow[]> {
    const existing = await this.repo.roles(venueId, db);
    if (existing.length) return existing;
    const seeds = initialRoles(await this.repo.venueType(venueId, db), await this.repo.usedKeys(venueId, db));
    await this.repo.insertRoles(this.rows(venueId, seeds, 0), db);
    return this.repo.roles(venueId, db);
  }

  /** Seeds the preset of a just chosen type when the venue has no roles yet. */
  async seedIfEmpty(venueId: string, db?: Db): Promise<void> {
    await this.ensure(venueId, db);
  }

  async list(ownerId: string, id: string) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.roles_manage', 'venue.staff_manage', 'venue.shifts_manage');
    const roles = await this.ensure(venueId);
    const venueType = await this.repo.venueType(venueId);
    return {
      venue_type: venueType,
      roles: roles.map(presentRole),
      // Preset roles of the current type the venue does not have (offered after a type change).
      suggested: missingPresetRoles(venueType, roles.map((r) => r.key)).map((s) => s.key),
    };
  }

  async create(ownerId: string, id: string, input: RoleInput) {
    const standing = await this.access.requireStanding(ownerId, id, 'venue.roles_manage');
    const venueId = standing.venueId;
    const permissions = cleanPermissions(input.permissions ?? []);
    assertGrantable(standing, permissions);
    const roles = await this.ensure(venueId);
    if (roles.length >= MAX_ROLES) throw conflict('too_many_roles');
    const name = cleanRoleName(input.name ?? '');
    if (!name) throw badRequest('invalid_name');
    if (roles.some((r) => r.name.toLowerCase() === name.toLowerCase())) throw conflict('role_exists');
    const color = (input.color ?? '').trim() || ROLE_COLORS[roles.length % ROLE_COLORS.length];
    if (!validColor(color)) throw badRequest('invalid_color');
    const minStaffing = cleanStaffing(input.min_staffing ?? []);
    if (!minStaffing) throw badRequest('invalid_min_staffing');
    const roleId = randomUUID();
    await this.repo.insertRoles([
      {
        id: roleId,
        venueId,
        key: customRoleKey(roleId),
        name,
        color: color.toLowerCase(),
        inSchedule: input.in_schedule ?? true,
        position: Math.max(-1, ...roles.map((r) => r.position)) + 1,
        isSystem: false,
        permissions,
        minStaffing,
        createdAt: this.clock.now().toISOString(),
      },
    ]);
    await this.journal.log({ venueId, actorId: ownerId, action: 'ROLE_CREATED', target: { type: 'role', id: roleId, label: name } });
    return presentRole((await this.repo.role(roleId))!);
  }

  /** A role of the venue the user may manage roles of; a member may not touch a role that may do more than they may. */
  private async venueRole(ownerId: string, id: string, roleId: string): Promise<{ role: RoleRow; standing: VenueStanding }> {
    const standing = await this.access.requireStanding(ownerId, id, 'venue.roles_manage');
    const role = await this.repo.role(roleId);
    if (!role || role.venueId !== standing.venueId) throw notFound('not_found');
    assertGrantable(standing, role.permissions);
    return { role, standing };
  }

  /** A role of the venue whose schedule minimum the user may set (roles or shifts managers). */
  private async staffingRole(ownerId: string, id: string, roleId: string): Promise<{ role: RoleRow; standing: VenueStanding }> {
    const standing = await this.access.requireStanding(ownerId, id, 'venue.roles_manage', 'venue.shifts_manage');
    const role = await this.repo.role(roleId);
    if (!role || role.venueId !== standing.venueId) throw notFound('not_found');
    return { role, standing };
  }

  /** 403 permission_required when a member would hand out (or take away) a role that may do more than they may. */
  async checkGrant(standing: VenueStanding, key: string): Promise<void> {
    if (standing.role !== 'staff') return;
    if (key === CO_OWNER_ROLE) return assertGrantable(standing, ROLE_PERMISSIONS);
    const role = (await this.ensure(standing.venueId)).find((r) => r.key === key);
    assertGrantable(standing, permissionsOrFallback(role?.permissions));
  }

  /** Rename (empty name on a preset role restores its translated name), recolour, planner flag, order. */
  async update(ownerId: string, id: string, roleId: string, input: RoleInput) {
    const onlyStaffing = input.min_staffing !== undefined && Object.entries(input).every(([k, v]) => k === 'min_staffing' || v === undefined);
    // The schedule's minimum alone may be set by whoever plans shifts (BACKEND_TASKS №31): it grants nothing.
    const { role, standing } = onlyStaffing ? await this.staffingRole(ownerId, id, roleId) : await this.venueRole(ownerId, id, roleId);
    const patch: Partial<RoleRow> = {};
    if (input.min_staffing !== undefined) {
      const minStaffing = cleanStaffing(input.min_staffing);
      if (!minStaffing) throw badRequest('invalid_min_staffing');
      patch.minStaffing = minStaffing;
    }
    if (input.name !== undefined) {
      const name = cleanRoleName(input.name);
      if (!name && !(role.isSystem && isPresetKey(role.key) && !input.name.trim())) throw badRequest('invalid_name');
      if (name) {
        const others = (await this.repo.roles(role.venueId)).filter((r) => r.id !== role.id);
        if (others.some((r) => r.name.toLowerCase() === name.toLowerCase())) throw conflict('role_exists');
      }
      patch.name = name ?? '';
    }
    if (input.color !== undefined) {
      if (!validColor(input.color)) throw badRequest('invalid_color');
      patch.color = input.color.trim().toLowerCase();
    }
    if (input.in_schedule !== undefined) patch.inSchedule = input.in_schedule;
    if (input.position !== undefined) patch.position = input.position;
    if (input.permissions !== undefined) {
      patch.permissions = cleanPermissions(input.permissions);
      assertGrantable(standing, patch.permissions);
    }
    if (!Object.keys(patch).length) return presentRole(role);
    const updated = await this.repo.updateRole(role.id, patch);
    const pick = (r: RoleRow) => ({ name: r.name, color: r.color, in_schedule: r.inSchedule, position: r.position, permissions: r.permissions, min_staffing: staffingLine(r.minStaffing) });
    const changes = changesOf(pick(role), pick(updated));
    if (changes.length) await this.journal.log({ venueId: role.venueId, actorId: ownerId, action: 'ROLE_UPDATED', target: { type: 'role', id: role.id, label: updated.name || role.key }, changes });
    return presentRole(updated);
  }

  /** Custom roles only; members holding it move to `reassignTo` (409 role_in_use without one). */
  async remove(ownerId: string, id: string, roleId: string, reassignTo?: string) {
    const { role, standing } = await this.venueRole(ownerId, id, roleId);
    const target = reassignTo?.trim() || undefined;
    if (target && !(await this.repo.roles(role.venueId)).some((r) => r.key === target)) throw badRequest('bad_reassign');
    if (target) await this.checkGrant(standing, target);
    const members = await this.repo.membersWithRole(role.venueId, role.key);
    const blocker = deleteBlocker(role, members, target);
    if (blocker === 'bad_reassign') throw badRequest(blocker);
    if (blocker) throw conflict(blocker, { members });
    await this.repo.deleteRole(role, target, this.clock.now().toISOString().slice(0, 10));
    await this.journal.log({ venueId: role.venueId, actorId: ownerId, action: 'ROLE_DELETED', target: { type: 'role', id: role.id, label: role.name || role.key }, ...(target ? { note: `→ ${target}` } : {}) });
    return { ok: true, reassigned: target ? members : 0 };
  }

  /** Adds the preset roles of the venue type it is missing (all, or the listed keys). */
  async addPreset(ownerId: string, id: string, keys?: string[]) {
    const standing = await this.access.requireStanding(ownerId, id, 'venue.roles_manage');
    const venueId = standing.venueId;
    const roles = await this.ensure(venueId);
    const wanted = keys?.length ? new Set(keys) : undefined;
    const missing = missingPresetRoles(await this.repo.venueType(venueId), roles.map((r) => r.key)).filter((s) => !wanted || wanted.has(s.key));
    assertGrantable(standing, missing.flatMap((s) => s.permissions));
    if (roles.length + missing.length > MAX_ROLES) throw conflict('too_many_roles');
    await this.repo.insertRoles(this.rows(venueId, missing, Math.max(-1, ...roles.map((r) => r.position)) + 1));
    if (missing.length) await this.journal.log({ venueId, actorId: ownerId, action: 'ROLES_PRESET_ADDED', target: { type: 'role', label: missing.map((m) => m.key).join(', ') } });
    return (await this.repo.roles(venueId)).map(presentRole);
  }

  /** A role key the venue has (for invites and assignment); '' picks the first planner role. */
  async resolveKey(venueId: string, key: string): Promise<string> {
    const roles = await this.ensure(venueId);
    const k = key.trim();
    if (!k) return (roles.find((r) => r.inSchedule) ?? roles[0])?.key ?? 'waiter';
    if (k.toLowerCase() === CO_OWNER_ROLE) return CO_OWNER_ROLE;
    const role = roles.find((r) => r.key === k) ?? roles.find((r) => r.key.toLowerCase() === k.toLowerCase());
    if (!role) throw badRequest('unknown_role');
    return role.key;
  }

  /** Display labels of roles by venue and key, for shifts and team lists (no seeding). */
  async labels(venueIds: string[]): Promise<Map<string, RoleLabel>> {
    const map = new Map<string, RoleLabel>();
    for (const r of await this.repo.rolesOf([...new Set(venueIds)])) map.set(`${r.venueId}\u0000${r.key}`, { name: r.name, color: r.color });
    return map;
  }

  /** Colour of a key without a venue row (preset default or neutral). */
  static fallbackColor(key: string): string {
    if (key === CO_OWNER_ROLE) return CO_OWNER_COLOR;
    return presetSeed(key)?.color ?? '#64748b';
  }
}
