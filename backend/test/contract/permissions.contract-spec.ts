import { api, DEMO, localTime, login, newGuest, publishedVenue } from './client.js';

// BACKEND_TASKS №20: what a team member may do follows their venue role; №36: GET /me/venues.

let venue: Awaited<ReturnType<typeof publishedVenue>>;
let other: Awaited<ReturnType<typeof publishedVenue>>;
const t = (s: string) => ({ ru: s, en: s, ro: s });
const vpath = (p = '') => `/api/v1/restaurant/venues/${venue.venueId}${p}`;
/** Role keys by name: the test venue has no type, so only waiter and cook are preset. */
const roleKey: Record<string, string> = { cook: 'cook', waiter: 'waiter' };
const HOST = ['floor.tables', 'floor.waitlist', 'venue.reservations'];
const MANAGER = ['floor.orders', 'floor.calls', 'floor.tables', 'floor.waitlist', 'guests.verify_18', 'venue.menu_stop', 'venue.menu_edit', 'venue.floor_edit', 'venue.rules_edit', 'venue.reservations', 'venue.shifts_manage', 'venue.staff_manage', 'venue.roles_manage', 'venue.profile_edit', 'venue.analytics', 'venue.audit'];

async function addRole(name: string, permissions: string[]): Promise<string> {
  const res = await api('POST', vpath('/roles'), { token: venue.ownerToken, body: { name, permissions } });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.role.key;
}

/** A fresh account joined to the venue with a role; returns its token. */
async function member(role: string): Promise<string> {
  const guest = await newGuest(`perm-${role}`);
  const res = await api('POST', vpath('/staff/invite'), { token: venue.ownerToken, body: { email: guest.email, role: roleKey[role] ?? role } });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return guest.token;
}

const denied = (res: { status: number; body: any }) => {
  expect(res.status, JSON.stringify(res.body)).toBe(403);
  return res.body.error;
};

beforeAll(async () => {
  venue = await publishedVenue();
  other = await publishedVenue();
  roleKey.host = await addRole('Хостес', HOST);
  roleKey.manager = await addRole('Менеджер', MANAGER);
});

describe('venue role permissions (№20)', () => {
  it('a cook stops dishes but does not edit the menu, rules, bookings or the journal', async () => {
    const cook = await member('cook');
    const dish = (await api('POST', vpath('/menu'), { token: venue.ownerToken, body: { category: t('Main'), name: t('Сарма'), price: 60 } })).body.item;

    expect((await api('GET', vpath('/menu'), { token: cook })).status).toBe(200);
    expect((await api('POST', vpath(`/menu/${dish.id}/stop`), { token: cook, body: { stopped: true } })).status).toBe(200);
    expect(denied(await api('POST', vpath('/menu'), { token: cook, body: { category: t('Main'), name: t('X'), price: 1 } }))).toBe('permission_required');
    expect(denied(await api('PATCH', vpath(`/menu/${dish.id}`), { token: cook, body: { price: 1 } }))).toBe('permission_required');
    expect(denied(await api('PATCH', vpath('/booking-rules'), { token: cook, body: { hold_minutes: 5 } }))).toBe('permission_required');
    expect(denied(await api('GET', vpath('/analytics'), { token: cook }))).toBe('permission_required');
    expect(denied(await api('GET', '/api/v1/restaurant/activity', { token: cook, query: { venue_id: venue.venueId } }))).toBe('permission_required');
    expect(denied(await api('POST', vpath('/staff/invite'), { token: cook, body: { email: 'x@contract.test' } }))).toBe('permission_required');
    // The staff panel: orders yes, waiter calls no.
    expect((await api('GET', '/api/v1/staff/orders', { token: cook, query: { venue_id: venue.venueId } })).status).toBe(200);
    expect(denied(await api('GET', '/api/v1/staff/waiter-calls', { token: cook, query: { venue_id: venue.venueId } }))).toBe('permission_required');
    // Bookings: the cabinet list has nothing for them, and no venue they do not work at.
    expect((await api('GET', '/api/v1/restaurant/reservations', { token: cook })).body.reservations).toEqual([]);
    // Another venue is not theirs at all.
    expect(denied(await api('GET', `/api/v1/restaurant/venues/${other.venueId}/menu`, { token: cook }))).toBe('forbidden');
    expect(denied(await api('GET', `/api/v1/restaurant/venues/${other.venueId}/shifts`, { token: cook }))).toBe('forbidden');
    expect((await api('GET', vpath('/shifts'), { token: cook })).status).toBe(200);
  });

  it('a host sees and handles the venue bookings', async () => {
    const host = await member('host');
    const guest = await newGuest('perm-booking');
    const booked = await api('POST', '/api/v1/reservations', { token: guest.token, body: { venue_id: venue.venueId, table_id: venue.tables[0].id, guests: 2, reserved_for: localTime(3, '14:00') } });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const id = booked.body.reservation.id;

    const list = await api('GET', '/api/v1/restaurant/reservations', { token: host });
    expect(list.status).toBe(200);
    expect(list.body.reservations.map((r: any) => r.id)).toContain(id);
    expect(list.body.reservations.every((r: any) => r.venue_id === venue.venueId)).toBe(true);
    const cancelled = await api('POST', `/api/v1/restaurant/reservations/${id}/cancel`, { token: host, body: { reason: 'Санитарный день' } });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(denied(await api('PUT', vpath('/tables'), { token: host, body: { tables: venue.tables } }))).toBe('permission_required');
  });

  it('a member hands out only what they may do themselves', async () => {
    const lead = await member(await addRole('Старший смены', ['floor.orders', 'venue.menu_stop', 'venue.staff_manage']));

    const cook = await newGuest('perm-hired');
    const hired = await api('POST', vpath('/staff/invite'), { token: lead, body: { email: cook.email, role: 'cook' } });
    expect(hired.status, JSON.stringify(hired.body)).toBe(201);
    const team = await api('GET', vpath('/staff'), { token: lead });
    expect(team.body.staff.map((m: any) => m.id)).toContain(hired.body.staff.id);

    const boss = await newGuest('perm-boss');
    expect(denied(await api('POST', vpath('/staff/invite'), { token: lead, body: { email: boss.email, role: roleKey.manager } }))).toBe('permission_required');
    expect(denied(await api('PATCH', vpath(`/staff/${hired.body.staff.id}`), { token: lead, body: { role: roleKey.host } }))).toBe('permission_required');
    expect(denied(await api('POST', vpath('/roles'), { token: lead, body: { name: 'Аналитик' } }))).toBe('permission_required');
  });

  it('a manager reads the journal; the owner can change what a role may do', async () => {
    const manager = await member('manager');
    expect((await api('GET', '/api/v1/restaurant/activity', { token: manager, query: { venue_id: venue.venueId } })).status).toBe(200);
    const feed = await api('GET', '/api/v1/restaurant/activity', { token: manager });
    expect(feed.body.activity.every((e: any) => e.venue_id === venue.venueId)).toBe(true);

    const roles = (await api('GET', vpath('/roles'), { token: venue.ownerToken })).body.roles;
    const cookRole = roles.find((r: any) => r.key === 'cook');
    const cook = await member('cook');
    await api('PATCH', vpath(`/roles/${cookRole.id}`), { token: venue.ownerToken, body: { permissions: ['floor.orders'] } });
    const dish = (await api('POST', vpath('/menu'), { token: venue.ownerToken, body: { category: t('Main'), name: t('Мамалыга'), price: 30 } })).body.item;
    expect(denied(await api('POST', vpath(`/menu/${dish.id}/stop`), { token: cook, body: { stopped: true } }))).toBe('permission_required');
    await api('PATCH', vpath(`/roles/${cookRole.id}`), { token: venue.ownerToken, body: { permissions: cookRole.permissions } });
  });
});

describe('GET /me/venues (№36)', () => {
  it('lists owned and staffed venues with the permissions there', async () => {
    const mine = await api('GET', '/api/v1/me/venues', { token: venue.ownerToken });
    expect(mine.status).toBe(200);
    expect(mine.body.admin).toBe(false);
    expect(mine.body.venues.find((v: any) => v.venue_id === venue.venueId)).toMatchObject({ role: 'owner', published: true, application_id: expect.any(String) });
    expect(mine.body.venues.find((v: any) => v.venue_id === venue.venueId).permissions).toContain('venue.audit');

    const host = await member('host');
    const staffed = (await api('GET', '/api/v1/me/venues', { token: host })).body;
    expect(staffed.venues).toHaveLength(1);
    expect(staffed.venues[0]).toMatchObject({ venue_id: venue.venueId, role: 'staff', published: true, staff_role: { key: roleKey.host, name: 'Хостес' } });
    expect(staffed.venues[0].permissions).toEqual(expect.arrayContaining(['floor.tables', 'venue.reservations']));
    expect(staffed.venues[0].permissions).not.toContain('venue.menu_edit');

    const guest = await newGuest('perm-none');
    expect((await api('GET', '/api/v1/me/venues', { token: guest.token })).body).toEqual({ admin: false, venues: [] });
    expect((await api('GET', '/api/v1/me/venues', { token: await login(DEMO.admin.email, DEMO.admin.password) })).body.admin).toBe(true);
    expect((await api('GET', '/api/v1/me/venues')).status).toBe(401);
  });
});
