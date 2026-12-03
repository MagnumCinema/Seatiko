import { api, chisinauDate, newGuest, publishedVenue } from './client.js';

// BACKEND_TASKS №30: the server keeps the schedule honest, whatever the browser sends.
let venue: Awaited<ReturnType<typeof publishedVenue>>;
let other: Awaited<ReturnType<typeof publishedVenue>>;
let person: Awaited<ReturnType<typeof newGuest>>;
let member: any;
let elsewhere: any;
const shifts = (v = venue) => `/api/v1/restaurant/venues/${v.venueId}/shifts`;
const add = (body: Record<string, unknown>, v = venue, staffId = member.id) => api('POST', shifts(v), { token: v.ownerToken, body: { staff_id: staffId, ...body } });

beforeAll(async () => {
  venue = await publishedVenue();
  other = await publishedVenue();
  person = await newGuest('rules');
  member = (await api('POST', `/api/v1/restaurant/venues/${venue.venueId}/staff/invite`, { token: venue.ownerToken, body: { email: person.email } })).body.staff;
  elsewhere = (await api('POST', `/api/v1/restaurant/venues/${other.venueId}/staff/invite`, { token: other.ownerToken, body: { email: person.email } })).body.staff;
});

describe('shift rules on the server (№30)', () => {
  it('takes only HH:MM, refuses zero length and days already over', async () => {
    expect((await add({ date: chisinauDate(5), start_time: '9:5', end_time: '18:00' })).body.error).toBe('invalid_time');
    expect((await add({ date: chisinauDate(5), start_time: '10:00', end_time: '10:00' })).body.error).toBe('zero_length');
    expect((await add({ date: chisinauDate(-2), start_time: '10:00', end_time: '18:00' })).body.error).toBe('shift_ended');
  });

  it('finds overlaps across midnight and across the person’s venues', async () => {
    expect((await add({ date: chisinauDate(10), start_time: '20:00', end_time: '02:00' })).status).toBe(201);
    const night = await add({ date: chisinauDate(11), start_time: '01:00', end_time: '05:00' });
    expect(night.status).toBe(409);
    expect(night.body).toMatchObject({ error: 'conflict', reason: 'overlap' });
    // The same person in another venue cannot be there at the same time.
    expect((await add({ date: chisinauDate(10), start_time: '22:00', end_time: '23:30' }, other, elsewhere.id)).body).toMatchObject({ error: 'conflict', reason: 'overlap' });
  });

  it('asks before less than 11 hours of rest, and warns when allowed', async () => {
    expect((await add({ date: chisinauDate(20), start_time: '14:00', end_time: '23:00' })).status).toBe(201);
    expect((await add({ date: chisinauDate(21), start_time: '06:00', end_time: '14:00' })).body.error).toBe('short_rest');
    const allowed = await add({ date: chisinauDate(21), start_time: '06:00', end_time: '14:00', allow_short_rest: true });
    expect(allowed.status).toBe(201);
    expect(allowed.body.warnings).toEqual(['short_rest']);
  });

  it('edits a shift in one step, checked without itself, back to waiting for confirmation', async () => {
    const shift = (await add({ date: chisinauDate(30), start_time: '10:00', end_time: '18:00' })).body.shift;
    await api('POST', `/api/v1/staff/shifts/${shift.id}/respond`, { token: person.token, body: { status: 'CONFIRMED' } });
    const moved = await api('PATCH', `${shifts()}/${shift.id}`, { token: venue.ownerToken, body: { start_time: '12:00', end_time: '20:00', note: 'позже' } });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body.shift).toMatchObject({ id: shift.id, start_time: '12:00', end_time: '20:00', note: 'позже', status: 'PENDING' });
    expect((await api('PATCH', `${shifts()}/${shift.id}`, { token: venue.ownerToken, body: { date: chisinauDate(10), start_time: '21:00', end_time: '23:00' } })).body.reason).toBe('overlap');
  });

  it('reports what a batch skipped and why', async () => {
    const res = await api('POST', `${shifts()}/batch`, { token: venue.ownerToken, body: { staff_ids: [member.id], dates: [chisinauDate(40), chisinauDate(-3), chisinauDate(40)], start_time: '09:00', end_time: '17:00' } });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.shifts).toHaveLength(1);
    expect(res.body.skipped).toEqual([
      { staff_id: member.id, date: chisinauDate(-3), reason: 'ended' },
      { staff_id: member.id, date: chisinauDate(40), reason: 'overlap' },
    ]);
  });
});

describe('minimum staffing per role (№31)', () => {
  const roles = () => `/api/v1/restaurant/venues/${venue.venueId}/roles`;
  const day = chisinauDate(50);
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay() || 7;
  let roleId: string;

  beforeAll(async () => {
    const list = await api('GET', roles(), { token: venue.ownerToken });
    roleId = list.body.roles.find((r: any) => r.key === member.role).id;
  });

  it('keeps the rules with the role, checked and with ids', async () => {
    const res = await api('PATCH', `${roles()}/${roleId}`, {
      token: venue.ownerToken,
      body: { min_staffing: [{ days: [7, 1, 2, 3, 4, 5, 6, 6], min: 2 }, { id: 'evening', days: [weekday], from: '18:00', to: '23:00', min: 1 }] },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.role.min_staffing).toEqual([
      { id: expect.any(String), days: [1, 2, 3, 4, 5, 6, 7], min: 2 },
      { id: 'evening', days: [weekday], from: '18:00', to: '23:00', min: 1 },
    ]);
    const list = await api('GET', roles(), { token: venue.ownerToken });
    expect(list.body.roles.find((r: any) => r.id === roleId).min_staffing).toHaveLength(2);
  });

  it('refuses rules the planner could not show', async () => {
    const half = await api('PATCH', `${roles()}/${roleId}`, { token: venue.ownerToken, body: { min_staffing: [{ days: [1], from: '18:00', min: 1 }] } });
    expect(half.status).toBe(400);
    expect(half.body).toMatchObject({ error: 'invalid_min_staffing', reason: 'window' });
    const many = await api('PATCH', `${roles()}/${roleId}`, { token: venue.ownerToken, body: { min_staffing: Array.from({ length: 7 }, () => ({ days: [1], min: 1 })) } });
    expect(many.body).toMatchObject({ error: 'invalid_min_staffing', reason: 'too_many_rules' });
  });

  it('reports the days and hours below the minimum', async () => {
    expect((await add({ date: day, start_time: '10:00', end_time: '20:00' })).status).toBe(201);
    const res = await api('GET', `${shifts()}/coverage?from=${day}&to=${day}`, { token: venue.ownerToken });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.roles_with_rules).toContain(member.role);
    expect(res.body.shortages).toEqual([
      { date: day, role: member.role, rule_id: expect.any(String), need: 2, have: 1, window: null, gaps: [] },
      { date: day, role: member.role, rule_id: 'evening', need: 1, have: 0, window: { from: '18:00', to: '23:00' }, gaps: [{ from: '20:00', to: '23:00', have: 0 }] },
    ]);
    expect(res.body.short_days).toEqual({ [member.role]: [day] });
    // The team sees it too.
    expect((await api('GET', `${shifts()}/coverage?from=${day}&to=${day}`, { token: person.token })).status).toBe(200);
  });

  it('checks the period', async () => {
    expect((await api('GET', `${shifts()}/coverage?from=${day}&to=${chisinauDate(49)}`, { token: venue.ownerToken })).body.error).toBe('invalid_range');
    expect((await api('GET', `${shifts()}/coverage?from=${chisinauDate(1)}&to=${chisinauDate(80)}`, { token: venue.ownerToken })).body.error).toBe('range_too_long');
    const week = await api('GET', `${shifts()}/coverage`, { token: venue.ownerToken });
    expect(week.body).toMatchObject({ from: chisinauDate(0), to: chisinauDate(6) });
  });

  it('[] clears the rules', async () => {
    const res = await api('PATCH', `${roles()}/${roleId}`, { token: venue.ownerToken, body: { min_staffing: [] } });
    expect(res.body.role.min_staffing).toEqual([]);
  });
});
