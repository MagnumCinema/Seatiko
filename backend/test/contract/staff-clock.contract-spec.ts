import { api, chisinauDate, joinTeam, newGuest, publishedVenue } from './client.js';

// Staff clock in / out against the planned schedule (BACKEND_TASKS №44).

let venue: Awaited<ReturnType<typeof publishedVenue>>;
let waiter: Awaited<ReturnType<typeof newGuest>>;
let member: any;
let day: string;

beforeAll(async () => {
  venue = await publishedVenue();
  waiter = await newGuest('clock');
  member = (await joinTeam(venue.venueId, venue.ownerToken, waiter)).body.staff;
  day = chisinauDate(0);
});

describe('staff clock', () => {
  it('clocks in and out inside the planned window, flags late, blocks double clock-in', async () => {
    const shift = await api('POST', `/api/v1/restaurant/venues/${venue.venueId}/shifts`, {
      token: venue.ownerToken,
      body: { staff_id: member.id, date: day, start_time: '00:00', end_time: '23:30' },
    });
    expect(shift.status, JSON.stringify(shift.body)).toBe(201);

    const tooEarlyVenue = await publishedVenue();
    const earlyWaiter = await newGuest('clock-early');
    const earlyMember = (await joinTeam(tooEarlyVenue.venueId, tooEarlyVenue.ownerToken, earlyWaiter)).body.staff;
    const future = chisinauDate(3);
    await api('POST', `/api/v1/restaurant/venues/${tooEarlyVenue.venueId}/shifts`, {
      token: tooEarlyVenue.ownerToken,
      body: { staff_id: earlyMember.id, date: future, start_time: '10:00', end_time: '18:00' },
    });
    const outside = await api('POST', '/api/v1/staff/clock-in', { token: earlyWaiter.token, body: { venue_id: tooEarlyVenue.venueId } });
    expect(outside.status).toBe(409);
    expect(outside.body.error).toMatch(/no_shift|outside_window/);

    const status = await api('GET', '/api/v1/staff/clock', { token: waiter.token, query: { venue_id: venue.venueId } });
    expect(status.status).toBe(200);
    expect(status.body.on_shift).toBe(false);

    const inn = await api('POST', '/api/v1/staff/clock-in', { token: waiter.token, body: { venue_id: venue.venueId } });
    expect(inn.status, JSON.stringify(inn.body)).toBe(200);
    expect(inn.body.clock).toMatchObject({ staff_id: member.id, late: expect.any(Boolean), auto_closed: false });
    expect(inn.body.staff.on_shift).toBe(true);
    expect(inn.body.staff.on_shift_since).toBeTruthy();

    const again = await api('POST', '/api/v1/staff/clock-in', { token: waiter.token, body: { venue_id: venue.venueId } });
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('already_clocked_in');

    const onShift = await api('GET', `/api/v1/restaurant/venues/${venue.venueId}/staff/on-shift`, { token: venue.ownerToken });
    expect(onShift.status).toBe(200);
    expect(onShift.body.staff.some((s: any) => s.id === member.id && s.on_shift)).toBe(true);

    const out = await api('POST', '/api/v1/staff/clock-out', { token: waiter.token, body: { venue_id: venue.venueId } });
    expect(out.status, JSON.stringify(out.body)).toBe(200);
    expect(out.body.clock.clocked_out_at).toBeTruthy();
    expect(out.body.staff.on_shift).toBe(false);
    expect(out.body.clock.actual_minutes).toBeGreaterThanOrEqual(0);
    expect(out.body.clock.planned.minutes).toBeGreaterThan(0);

    const history = await api('GET', `/api/v1/restaurant/venues/${venue.venueId}/staff/${member.id}/clock`, { token: venue.ownerToken });
    expect(history.status).toBe(200);
    expect(history.body.events.length).toBeGreaterThanOrEqual(1);
    expect(history.body.events[0]).toMatchObject({ staff_id: member.id, shift_id: shift.body.shift.id });
  });

  it('blocks REVOKED members from clocking in', async () => {
    const v = await publishedVenue();
    const guest = await newGuest('clock-revoked');
    const m = (await joinTeam(v.venueId, v.ownerToken, guest)).body.staff;
    await api('POST', `/api/v1/restaurant/venues/${v.venueId}/shifts`, {
      token: v.ownerToken,
      body: { staff_id: m.id, date: chisinauDate(0), start_time: '00:00', end_time: '23:30' },
    });
    const deactivated = await api('POST', `/api/v1/restaurant/venues/${v.venueId}/staff/${m.id}/deactivate`, { token: v.ownerToken });
    expect(deactivated.status).toBe(200);
    const inn = await api('POST', '/api/v1/staff/clock-in', { token: guest.token, body: { venue_id: v.venueId } });
    expect(inn.status).toBe(409);
    expect(inn.body.error).toBe('staff_revoked');
  });

  it('rejects the old owner on_shift toggle', async () => {
    const gone = await api('POST', `/api/v1/restaurant/venues/${venue.venueId}/staff/${member.id}/shift`, {
      token: venue.ownerToken,
      body: { on_shift: true },
    });
    expect(gone.status).toBeGreaterThanOrEqual(400);
  });
});
