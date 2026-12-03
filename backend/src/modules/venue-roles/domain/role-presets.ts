import type { StaffingRule } from '../../../database/schema/restaurant.js';
// Venue formats and the team roles suggested for each of them.
// Type ids match RestaurantTypeId in the web app (lib/discover-preferences.ts).

export const VENUE_TYPES = ['restaurant', 'cafe', 'bar', 'fast_food', 'fine_dining', 'pub', 'pizzeria', 'bakery', 'wine_bar'] as const;
export type VenueType = (typeof VENUE_TYPES)[number];

export const isVenueType = (v: string): v is VenueType => (VENUE_TYPES as readonly string[]).includes(v);

/**
 * What a staff role may do at its venue (BACKEND_TASKS №20): floor.* and guests.verify_18 open parts
 * of the staff panel, venue.* parts of the owner's cabinet. Owners and admins may do everything.
 */
export const ROLE_PERMISSIONS = [
  'floor.orders',
  'floor.calls',
  'floor.tables',
  'floor.waitlist',
  'guests.verify_18',
  'venue.menu_stop',
  'venue.menu_edit',
  'venue.floor_edit',
  'venue.rules_edit',
  'venue.reservations',
  'venue.shifts_manage',
  'venue.staff_manage',
  'venue.roles_manage',
  'venue.profile_edit',
  'venue.analytics',
  // Pay rules, accruals and the accountant export (BACKEND_TASKS №74); owners only unless granted.
  'venue.finance',
  /** Read the venue journal (BACKEND_TASKS №33). */
  'venue.audit',
] as const;
export type Capability = (typeof ROLE_PERMISSIONS)[number];

export type RoleSeed = { key: string; color: string; inSchedule: boolean; permissions: string[] };

/**
 * «Совладелец / Партнёр» (BACKEND_TASKS №21): a system role every venue has without a row of its own —
 * every permission, but only the owner (and admins) may hand the venue over.
 */
export const CO_OWNER_ROLE = 'co_owner';
export const CO_OWNER_COLOR = '#b45309';

const FLOOR = ['floor.orders', 'floor.calls', 'floor.tables'];
const LEAD = [...FLOOR, 'floor.waitlist', 'guests.verify_18', 'venue.menu_stop', 'venue.reservations', 'venue.shifts_manage'];
const MANAGER = [...LEAD, 'venue.menu_edit', 'venue.floor_edit', 'venue.rules_edit', 'venue.staff_manage', 'venue.roles_manage', 'venue.profile_edit', 'venue.analytics', 'venue.audit'];

/** Every preset role: badge colour, whether it appears in the shift planner, default capabilities. */
export const PRESET_ROLES: Record<string, Omit<RoleSeed, 'key'>> = {
  waiter: { color: '#3b82f6', inSchedule: true, permissions: [...FLOOR, 'floor.waitlist', 'guests.verify_18'] },
  cook: { color: '#f59e0b', inSchedule: true, permissions: ['floor.orders', 'venue.menu_stop'] },
  chef: { color: '#ea580c', inSchedule: true, permissions: ['floor.orders', 'venue.menu_stop', 'venue.menu_edit'] },
  host: { color: '#ec4899', inSchedule: true, permissions: ['floor.tables', 'floor.waitlist', 'venue.reservations'] },
  manager: { color: '#8b5cf6', inSchedule: true, permissions: MANAGER },
  barista: { color: '#a16207', inSchedule: true, permissions: ['floor.orders', 'venue.menu_stop'] },
  pastry_chef: { color: '#f472b6', inSchedule: true, permissions: ['floor.orders', 'venue.menu_stop'] },
  cashier: { color: '#14b8a6', inSchedule: true, permissions: ['floor.orders'] },
  shift_lead: { color: '#6366f1', inSchedule: true, permissions: LEAD },
  sommelier: { color: '#9f1239', inSchedule: true, permissions: ['floor.orders', 'guests.verify_18', 'venue.menu_stop'] },
  bartender: { color: '#0ea5e9', inSchedule: true, permissions: ['floor.orders', 'guests.verify_18', 'venue.menu_stop'] },
  head_bartender: { color: '#0369a1', inSchedule: true, permissions: [...LEAD] },
  runner: { color: '#22c55e', inSchedule: true, permissions: ['floor.orders', 'floor.calls'] },
  pizzaiolo: { color: '#dc2626', inSchedule: true, permissions: ['floor.orders', 'venue.menu_stop'] },
  baker: { color: '#d97706', inSchedule: true, permissions: ['floor.orders', 'venue.menu_stop'] },
};

/** Preset role keys per venue type, in display order. */
export const TYPE_PRESETS: Record<VenueType, string[]> = {
  restaurant: ['waiter', 'cook', 'host', 'manager'],
  cafe: ['barista', 'pastry_chef', 'cashier', 'shift_lead'],
  fine_dining: ['waiter', 'chef', 'cook', 'host', 'sommelier', 'manager'],
  bar: ['bartender', 'waiter', 'host', 'head_bartender'],
  pub: ['bartender', 'waiter', 'host', 'head_bartender'],
  wine_bar: ['sommelier', 'bartender', 'waiter', 'manager'],
  pizzeria: ['pizzaiolo', 'cashier', 'runner', 'shift_lead'],
  bakery: ['baker', 'cashier', 'runner', 'shift_lead'],
  fast_food: ['cook', 'cashier', 'runner', 'shift_lead'],
};

/** Roles of a venue whose type is not chosen yet (the two the cabinet always had). */
export const FALLBACK_PRESET = ['waiter', 'cook'];

/** Colours offered for custom roles, also used when none is given. */
export const ROLE_COLORS = ['#3b82f6', '#f59e0b', '#22c55e', '#ec4899', '#8b5cf6', '#14b8a6', '#ef4444', '#0ea5e9', '#a16207', '#64748b'];

export const MAX_ROLES = 30;
export const MAX_ROLE_NAME = 40;

export const isPresetKey = (key: string) => Object.hasOwn(PRESET_ROLES, key);

export function presetSeed(key: string): RoleSeed | undefined {
  const p = PRESET_ROLES[key];
  return p ? { key, color: p.color, inSchedule: p.inSchedule, permissions: [...p.permissions] } : undefined;
}

/** Preset keys suggested for a venue type ('' or unknown → waiter and cook). */
export function presetKeys(type: string): string[] {
  return isVenueType(type) ? TYPE_PRESETS[type] : FALLBACK_PRESET;
}

/** Preset roles of a type that the venue does not have yet, in preset order. */
export function missingPresetRoles(type: string, existingKeys: Iterable<string>): RoleSeed[] {
  const have = new Set(existingKeys);
  return presetKeys(type)
    .filter((k) => !have.has(k))
    .map((k) => presetSeed(k)!)
    .filter(Boolean);
}

/**
 * Starting roles of a venue: the preset of its type plus every role key the team
 * already uses (old waiter/cook members), so nobody is left without a role.
 */
export function initialRoles(type: string, usedKeys: Iterable<string>): RoleSeed[] {
  const seeds = missingPresetRoles(type, []);
  const have = new Set(seeds.map((s) => s.key));
  let i = 0;
  for (const raw of usedKeys) {
    const key = raw.trim();
    if (!key || have.has(key)) continue;
    have.add(key);
    seeds.push(presetSeed(key) ?? { key, color: ROLE_COLORS[i++ % ROLE_COLORS.length], inSchedule: true, permissions: [] });
  }
  return seeds;
}

/** Trimmed role name, or undefined when empty or too long. */
export function cleanRoleName(name: string): string | undefined {
  const n = name.trim().replace(/\s+/g, ' ');
  return n && n.length <= MAX_ROLE_NAME ? n : undefined;
}

export const validColor = (c: string) => /^#[0-9a-f]{6}$/i.test(c.trim());

/** Keeps known capabilities only, without duplicates. */
export function cleanPermissions(list: string[]): string[] {
  return [...new Set(list.map((p) => p.trim()))].filter((p) => (ROLE_PERMISSIONS as readonly string[]).includes(p));
}

/**
 * Why a role cannot be deleted: system roles never; roles still held by staff
 * only with another role to move them to.
 */
export function deleteBlocker(role: { isSystem: boolean; key: string }, membersWithRole: number, reassignTo?: string): 'system_role' | 'role_in_use' | 'bad_reassign' | undefined {
  if (role.isSystem) return 'system_role';
  if (reassignTo !== undefined && reassignTo === role.key) return 'bad_reassign';
  if (membersWithRole > 0 && !reassignTo) return 'role_in_use';
  return undefined;
}

/** Key of a new custom role. */
export const customRoleKey = (id: string) => `custom-${id.replace(/-/g, '').slice(0, 12)}`;

/** Rules of a role's minimum staffing (BACKEND_TASKS №31). */
export const MAX_STAFFING_RULES = 6;
export const MAX_STAFFING_MIN = 20;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Minimum staffing of a role as stored, or null when it is malformed: up to 6 rules, each with weekdays
 * 1–7 (Monday first), a minimum 1–20 and either no hours (all day) or both `from` and `to` (HH:MM, not
 * equal; `to` before `from` runs past midnight). Days are sorted and deduplicated.
 */
export function cleanStaffing(raw: Array<{ id?: string; days: number[]; from?: string | null; to?: string | null; min: number }>): StaffingRule[] | null {
  if (raw.length > MAX_STAFFING_RULES) return null;
  const out: StaffingRule[] = [];
  for (const r of raw) {
    const days = [...new Set(r.days)].sort((a, b) => a - b);
    if (!days.length || days.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) return null;
    if (!Number.isInteger(r.min) || r.min < 1 || r.min > MAX_STAFFING_MIN) return null;
    const from = r.from || undefined;
    const to = r.to || undefined;
    if (Boolean(from) !== Boolean(to)) return null;
    if (from && to && (!HHMM.test(from) || !HHMM.test(to) || from === to)) return null;
    const id = r.id?.trim();
    if (id !== undefined && !/^[A-Za-z0-9_-]{1,40}$/.test(id)) return null;
    out.push({ ...(id ? { id } : {}), days, ...(from && to ? { from, to } : {}), min: r.min });
  }
  return out;
}
