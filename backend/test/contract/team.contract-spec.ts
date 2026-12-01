import { api, chisinauDate, newGuest, publishedVenue } from './client.js';

// BACKEND_TASKS №44: one membership per e-mail, name and phone, deactivation, removal with shifts.
let venue: Awaited<ReturnType<typeof publishedVenue>>;
const team = (path = '') => `/api/v1/restaurant/venues/${venue.venueId}/staff${path}`;
const shifts = () => `/api/v1/restaurant/venues/${venue.venueId}/shifts`;

beforeAll(async () => {
  venue = await publishedVenue();
});

async function hire(prefix: string) {
  const person = await newGuest(prefix);
  const member = (await api('POST', team('/invite'), { token: venue.ownerToken, body: { email: person.email } })).body.staff;
  return { person, member };
}

const addShift = (staffId: string, days: number) => api('POST', shifts(), { token: venue.ownerToken, body: { staff_id: staffId, date: chisinauDate(days), start_time: '10:00', end_time: '18:00' } });

describe('team (№44)', () => {
  it('keeps one membership per e-mail', async () => {
    const { person, member } = await hire('team-once');
    const again = await api('POST', team('/invite'), { token: venue.ownerToken, body: { email: person.email.toUpperCase(), role: 'cook' } });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ error: 'already_member', staff_id: member.id, status: 'ACTIVE' });
  });

  it('changes name and work phone, journaled', async () => {
    const { member } = await hire('team-edit');
    const res = await api('PATCH', team(`/${member.id}`), { token: venue.ownerToken, body: { name: 'Ion Popescu', phone: '+373 69 123 456' } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.staff).toMatchObject({ name: 'Ion Popescu', phone: '+373 69 123 456' });
    expect((await api('PATCH', team(`/${member.id}`), { token: venue.ownerToken, body: { phone: 'call me' } })).body.error).toBe('invalid_phone');
    const both = await api('PATCH', team(`/${member.id}`), { token: venue.ownerToken, body: { role: 'cook', name: 'Ion P.' } });
    expect(both.body.staff).toMatchObject({ role: 'cook', name: 'Ion P.' });
  });

  it('deactivates without deleting: no access, no new shifts, future shifts go, past history stays', async () => {
    const { person, member } = await hire('team-off');
    expect((await addShift(member.id, 2)).status).toBe(201);
    expect((await api('GET', '/api/v1/staff/orders', { token: person.token, query: { venue_id: venue.venueId } })).status).toBe(200);

    const off = await api('POST', team(`/${member.id}/deactivate`), { token: venue.ownerToken });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(off.body).toMatchObject({ staff: { id: member.id, status: 'REVOKED' }, deleted_shifts: 1 });
    expect((await api('POST', team(`/${member.id}/deactivate`), { token: venue.ownerToken })).body.error).toBe('already_inactive');
    expect((await api('GET', '/api/v1/staff/orders', { token: person.token, query: { venue_id: venue.venueId } })).status).toBe(403);
    expect((await addShift(member.id, 3)).body.error).toBe('staff_inactive');
    expect((await api('GET', team(), { token: venue.ownerToken })).body.staff.find((m: any) => m.id === member.id).status).toBe('REVOKED');

    const on = await api('POST', team(`/${member.id}/reactivate`), { token: venue.ownerToken });
    expect(on.body.staff.status).toBe('ACTIVE');
    expect((await api('POST', team(`/${member.id}/reactivate`), { token: venue.ownerToken })).body.error).toBe('not_inactive');
    expect((await addShift(member.id, 3)).status).toBe(201);
  });

  it('removes a member with their future shifts in one go, or keeps them', async () => {
    const a = await hire('team-rm-a');
    await addShift(a.member.id, 4);
    await addShift(a.member.id, 5);
    const gone = await api('DELETE', team(`/${a.member.id}`), { token: venue.ownerToken });
    expect(gone.body).toEqual({ ok: true, deleted_shifts: 2 });
    const left = (await api('GET', shifts(), { token: venue.ownerToken })).body.shifts;
    expect(left.some((s: any) => s.staff_id === a.member.id)).toBe(false);

    const b = await hire('team-rm-b');
    await addShift(b.member.id, 4);
    expect((await api('DELETE', team(`/${b.member.id}`), { token: venue.ownerToken, query: { future_shifts: 'keep' } })).body).toEqual({ ok: true, deleted_shifts: 0 });
  });
});
