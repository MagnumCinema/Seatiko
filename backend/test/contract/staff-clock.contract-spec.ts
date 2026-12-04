import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { CLOCK_AUTO_CLOSE_GRACE_MINUTES } from '../../src/modules/staff-team/domain/clock-rules.js';
import { venueLocalParts } from '../../src/core/time/time.js';
import { api, chisinauDate, joinTeam, localTime, newGuest, publishedVenue } from './client.js';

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

const hhmm = (minutes: number) => {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/** Open session whose planned end + grace is already past (SystemClock); API cannot create an ended shift. */
async function seedForgottenOpenSession(opts: {
  venueId: string;
  staffId: string;
  staffName: string;
  role: string;
  date: string;
  startTime: string;
  endTime: string;
  clockedInAt: string;
}) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required to seed an open clock session for the auto-close contract');
  const shiftId = randomUUID();
  const eventId = randomUUID();
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(
      `INSERT INTO work_shifts
        (id, venue_id, staff_id, staff_name, role, date, start_time, end_time, status, note, reason, status_before_request, worked_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'CONFIRMED','','','','')`,
      [shiftId, opts.venueId, opts.staffId, opts.staffName, opts.role, opts.date, opts.startTime, opts.endTime],
    );
    await client.query(
      `INSERT INTO staff_clock_events
        (id, venue_id, staff_id, shift_id, clocked_in_at, late, early_leave, auto_closed)
       VALUES ($1,$2,$3,$4,$5,false,false,false)`,
      [eventId, opts.venueId, opts.staffId, shiftId, opts.clockedInAt],
    );
    await client.query(`UPDATE staff_members SET on_shift = true, on_shift_since = $1 WHERE id = $2`, [opts.clockedInAt, opts.staffId]);
  } finally {
    await client.end();
  }
  return { shiftId, eventId };
}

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

  it('lazily auto-closes a forgotten session at planned end so the next clock-in succeeds', async () => {
    const v = await publishedVenue();
    const guest = await newGuest('clock-lazy');
    const m = (await joinTeam(v.venueId, v.ownerToken, guest)).body.staff;
    const now = venueLocalParts(new Date());
    const nowMin = now.hour * 60 + now.minute;
    const gracePast = CLOCK_AUTO_CLOSE_GRACE_MINUTES + 15;
    // Prefer a same-day past shift; early morning → yesterday afternoon so end+grace is always behind now.
    const sameDay = nowMin >= gracePast + 60;
    const pastDayOffset = sameDay ? 0 : -1;
    const pastDate = chisinauDate(pastDayOffset);
    const pastEndMin = sameDay ? nowMin - gracePast : 18 * 60;
    const pastStartMin = sameDay ? pastEndMin - 60 : 14 * 60;
    const pastStart = hhmm(pastStartMin);
    const pastEnd = hhmm(pastEndMin);
    const seeded = await seedForgottenOpenSession({
      venueId: v.venueId,
      staffId: m.id,
      staffName: m.name || m.email,
      role: m.role || 'waiter',
      date: pastDate,
      startTime: pastStart,
      endTime: pastEnd,
      clockedInAt: localTime(pastDayOffset, pastStart),
    });

    const nextStartMin = Math.max(0, nowMin - 10);
    const nextEndMin = (nextStartMin + 180) % (24 * 60);
    const nextStart = hhmm(nextStartMin);
    const nextEnd = hhmm(nextEndMin === nextStartMin ? nextStartMin + 60 : nextEndMin);
    const next = await api('POST', `/api/v1/restaurant/venues/${v.venueId}/shifts`, {
      token: v.ownerToken,
      body: { staff_id: m.id, date: chisinauDate(0), start_time: nextStart, end_time: nextEnd },
    });
    expect(next.status, JSON.stringify(next.body)).toBe(201);

    const inn = await api('POST', '/api/v1/staff/clock-in', { token: guest.token, body: { venue_id: v.venueId } });
    expect(inn.status, JSON.stringify(inn.body)).toBe(200);
    expect(inn.body.clock).toMatchObject({ staff_id: m.id, shift_id: next.body.shift.id, auto_closed: false });
    expect(inn.body.staff.on_shift).toBe(true);

    const history = await api('GET', `/api/v1/restaurant/venues/${v.venueId}/staff/${m.id}/clock`, { token: v.ownerToken });
    expect(history.status).toBe(200);
    const closed = history.body.events.find((e: any) => e.id === seeded.eventId);
    expect(closed).toMatchObject({
      id: seeded.eventId,
      shift_id: seeded.shiftId,
      auto_closed: true,
      early_leave: false,
      planned: { date: pastDate, start_time: pastStart, end_time: pastEnd },
    });
    expect(Date.parse(closed.clocked_out_at)).toBe(Date.parse(localTime(pastDayOffset, pastEnd)));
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
