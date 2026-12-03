import type { VenueActivityService } from '../venue-activity/venue-activity.js';
import { DomainError } from '../../core/errors/domain-error.js';
import type { Clock } from '../../core/time/time.js';
import type { VenueAccessService } from '../venue-access/venue-access.service.js';
import type { RoleRow, VenueRolesRepository } from './venue-roles.repository.js';
import { VenueRolesService } from './venue-roles.service.js';

/** In-memory roles and team of one venue. */
function setup(opts: { type?: string; staff?: string[]; owner?: boolean; member?: string[] } = {}) {
  const roles: RoleRow[] = [];
  const staff = [...(opts.staff ?? [])];
  const repo = {
    roles: async (venueId: string) => roles.filter((r) => r.venueId === venueId).sort((a, b) => a.position - b.position),
    rolesOf: async () => roles,
    role: async (id: string) => roles.find((r) => r.id === id),
    insertRoles: async (rows: RoleRow[]) => {
      for (const r of rows) if (!roles.some((x) => x.venueId === r.venueId && x.key === r.key)) roles.push({ ...r });
    },
    updateRole: async (id: string, patch: Partial<RoleRow>) => Object.assign(roles.find((r) => r.id === id)!, patch),
    deleteRole: async (role: RoleRow, reassignTo?: string) => {
      if (reassignTo) staff.forEach((k, i) => (k === role.key ? (staff[i] = reassignTo) : undefined));
      roles.splice(roles.indexOf(role), 1);
    },
    membersWithRole: async (_v: string, key: string) => staff.filter((k) => k === key).length,
    usedKeys: async () => [...new Set(staff)],
    venueType: async () => opts.type ?? '',
  } as unknown as VenueRolesRepository;
  const standing = async () => {
    if (opts.owner === false) throw new DomainError('forbidden', 403);
    return opts.member ? { venueId: 'venue-1', role: 'staff' as const, permissions: new Set(opts.member) } : { venueId: 'venue-1', role: 'owner' as const, permissions: new Set<string>() };
  };
  const access = {
    requireStanding: standing,
    requireCapability: async () => (await standing()).venueId,
  } as unknown as VenueAccessService;
  const clock = { now: () => new Date('2026-11-25T10:00:00Z') } as Clock;
  const journal = { log: vi.fn(async () => {}) } as unknown as VenueActivityService;
  return { service: new VenueRolesService(repo, access, clock, journal), roles, staff };
}

const code = async (p: Promise<unknown>) => p.then(() => 'ok', (e: DomainError) => e.code);

describe('VenueRolesService', () => {
  it('seeds a cafe with its preset and keeps the waiter role old staff use', async () => {
    const { service } = setup({ type: 'cafe', staff: ['waiter', 'waiter'] });
    const list = await service.list('owner', 'venue-1');
    expect(list.roles.map((r) => r.key)).toEqual(['barista', 'pastry_chef', 'cashier', 'shift_lead', 'waiter']);
    expect(list.roles.every((r) => r.is_system && r.name === '')).toBe(true);
    expect(list.suggested).toEqual([]);
  });

  it('suggests preset roles missing after a type change and adds them on request', async () => {
    const ctx = setup({ type: 'restaurant' });
    await ctx.service.ensure('venue-1');
    ctx.roles.splice(2); // venue keeps waiter + cook only
    expect((await ctx.service.list('owner', 'venue-1')).suggested).toEqual(['host', 'manager']);
    const after = await ctx.service.addPreset('owner', 'venue-1', ['host']);
    expect(after.map((r) => r.key)).toEqual(['waiter', 'cook', 'host']);
  });

  it('creates custom roles with validation and unique names', async () => {
    const { service } = setup({ type: 'bar' });
    const role = await service.create('owner', 'venue-1', { name: ' Кальянщик ', color: '#AABBCC', in_schedule: false });
    expect(role).toMatchObject({ name: 'Кальянщик', color: '#aabbcc', in_schedule: false, is_system: false });
    expect(role.key).toMatch(/^custom-/);
    expect(await code(service.create('owner', 'venue-1', { name: 'кальянщик' }))).toBe('role_exists');
    expect(await code(service.create('owner', 'venue-1', { name: '  ' }))).toBe('invalid_name');
    expect(await code(service.create('owner', 'venue-1', { name: 'Sushi', color: 'blue' }))).toBe('invalid_color');
  });

  it('renames a preset role and restores its translated name with an empty one', async () => {
    const { service, roles } = setup({ type: 'restaurant' });
    await service.ensure('venue-1');
    const waiter = roles.find((r) => r.key === 'waiter')!;
    expect((await service.update('owner', 'venue-1', waiter.id, { name: 'Официант зала' })).name).toBe('Официант зала');
    expect((await service.update('owner', 'venue-1', waiter.id, { name: '' })).name).toBe('');
  });

  it('never deletes system roles and moves members off a custom role first', async () => {
    const { service, roles, staff } = setup({ type: 'restaurant', staff: ['waiter'] });
    await service.ensure('venue-1');
    const waiter = roles.find((r) => r.key === 'waiter')!;
    expect(await code(service.remove('owner', 'venue-1', waiter.id))).toBe('system_role');
    const custom = await service.create('owner', 'venue-1', { name: 'Сушист' });
    staff.push(custom.key);
    expect(await code(service.remove('owner', 'venue-1', custom.id))).toBe('role_in_use');
    expect(await code(service.remove('owner', 'venue-1', custom.id, 'nope'))).toBe('bad_reassign');
    expect(await service.remove('owner', 'venue-1', custom.id, 'cook')).toEqual({ ok: true, reassigned: 1 });
    expect(staff).toEqual(['waiter', 'cook']);
    expect(roles.some((r) => r.key === custom.key)).toBe(false);
  });

  it('only lets the venue owner manage roles', async () => {
    const { service } = setup({ owner: false });
    expect(await code(service.list('guest', 'venue-1'))).toBe('forbidden');
    expect(await code(service.create('guest', 'venue-1', { name: 'X' }))).toBe('forbidden');
  });

  it('lets a member hand out only what they may do themselves (№20)', async () => {
    const lead = ['floor.orders', 'floor.tables', 'venue.menu_stop', 'venue.roles_manage', 'venue.staff_manage'];
    const { service, roles } = setup({ type: 'restaurant', member: lead });
    await service.ensure('venue-1');
    const inside = await service.create('lead', 'venue-1', { name: 'Раннер', permissions: ['floor.orders'] });
    expect(inside.permissions).toEqual(['floor.orders']);
    expect(await code(service.create('lead', 'venue-1', { name: 'Аналитик', permissions: ['venue.analytics'] }))).toBe('permission_required');
    expect(await code(service.update('lead', 'venue-1', inside.id, { permissions: ['floor.orders', 'venue.audit'] }))).toBe('permission_required');
    const manager = roles.find((r) => r.key === 'manager')!;
    expect(await code(service.update('lead', 'venue-1', manager.id, { name: 'Босс' }))).toBe('permission_required');
    const member = { venueId: 'venue-1', role: 'staff' as const, permissions: new Set(lead) };
    expect(await code(service.checkGrant(member, 'manager'))).toBe('permission_required');
    expect(await code(service.checkGrant(member, 'cook'))).toBe('ok');
    expect(await code(service.addPreset('lead', 'venue-1'))).toBe('ok');
  });

  it('resolves invite roles: empty picks the first planner role, unknown fails', async () => {
    const { service } = setup({ type: 'cafe' });
    expect(await service.resolveKey('venue-1', '')).toBe('barista');
    expect(await service.resolveKey('venue-1', 'Cashier')).toBe('cashier');
    expect(await code(service.resolveKey('venue-1', 'pilot'))).toBe('unknown_role');
  });

  it('keeps the minimum staffing of a role; a shift planner may set it without managing roles (№31)', async () => {
    const owner = setup({ type: 'restaurant' });
    await owner.service.ensure('venue-1');
    const waiter = owner.roles.find((r) => r.key === 'waiter')!;
    const saved = await owner.service.update('owner', 'venue-1', waiter.id, { min_staffing: [{ days: [6, 5, 5], from: '18:00', to: '23:00', min: 3 }] });
    expect(saved.min_staffing).toEqual([{ days: [5, 6], from: '18:00', to: '23:00', min: 3 }]);
    expect(await code(owner.service.update('owner', 'venue-1', waiter.id, { min_staffing: [{ days: [], min: 1 }] }))).toBe('invalid_min_staffing');
    expect(await code(owner.service.update('owner', 'venue-1', waiter.id, { min_staffing: [{ days: [1], from: '10:00', to: '10:00', min: 1 }] }))).toBe('invalid_min_staffing');

    const planner = setup({ type: 'restaurant', member: ['venue.shifts_manage'] });
    await planner.service.ensure('venue-1');
    const cook = planner.roles.find((r) => r.key === 'cook')!;
    expect((await planner.service.update('lead', 'venue-1', cook.id, { min_staffing: [{ days: [1, 2], min: 2 }] })).min_staffing).toEqual([{ days: [1, 2], min: 2 }]);
    expect(await code(planner.service.update('lead', 'venue-1', cook.id, { name: 'Повар', min_staffing: [] }))).toBe('permission_required');
  });
});
