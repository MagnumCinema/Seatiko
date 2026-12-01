import { api, chisinauDate, localTime, newGuest, publishedVenue } from './client.js';

// BACKEND_TASKS №23 (the guest's phone) and №29 (one booking list for the cabinet: details, filters, pages).

let venue: Awaited<ReturnType<typeof publishedVenue>>;
let other: Awaited<ReturnType<typeof publishedVenue>>;
// One active booking per guest: three guests, the first one with a phone.
const guests: Awaited<ReturnType<typeof newGuest>>[] = [];
const ids: string[] = [];

const list = (query: Record<string, string | number | undefined> = {}, token = venue.ownerToken) =>
  api('GET', '/api/v1/restaurant/reservations', { token, query: { venue_id: venue.venueId, ...query } });

beforeAll(async () => {
  venue = await publishedVenue();
  other = await publishedVenue();
  for (let i = 0; i < 3; i++) guests.push(await newGuest(`list-${i}`));
  await api('PATCH', '/api/v1/me', { token: guests[0].token, body: { phone: '+37369111222' } });
  for (const [i, [day, time, table]] of ([
    [2, '12:00', 0],
    [3, '13:00', 1],
    [4, '14:00', 2],
  ] as const).entries()) {
    const res = await api('POST', '/api/v1/reservations', {
      token: guests[i].token,
      body: { venue_id: venue.venueId, table_id: venue.tables[table].id, guests: 2, reserved_for: localTime(day, time), notes: day === 2 ? 'У окна' : undefined },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    ids.push(res.body.reservation.id);
  }
});

describe('cabinet booking list (№23, №29)', () => {
  it('gives every detail in one row, with the guest phone and the venue time zone', async () => {
    const res = await list();
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.timezone).toBe('Europe/Chisinau');
    expect(res.body.reservations.map((r: any) => r.id)).toEqual([...ids].reverse());
    expect(res.body.reservations.at(-1)).toMatchObject({
      guest_phone: '+37369111222',
      notes: 'У окна',
      source: 'WEB',
      duration_min: expect.any(Number),
      table_ids: [venue.tables[0].id],
      table_numbers: [venue.tables[0].number],
      updated_at: expect.any(String),
    });
    expect(res.body.reservations.at(-1).seated_at).toBeUndefined();
  });

  it('filters by venue day and status, and pages with a cursor', async () => {
    const day = await list({ from: chisinauDate(3), to: chisinauDate(3) });
    expect(day.body.reservations.map((r: any) => r.id)).toEqual([ids[1]]);
    await api('POST', `/api/v1/reservations/${ids[2]}/cancel`, { token: guests[2].token, body: {} });
    expect((await list({ status: 'CANCELLED' })).body.reservations.map((r: any) => r.id)).toEqual([ids[2]]);
    expect((await list({ status: 'CONFIRMED,PENDING' })).body.reservations.map((r: any) => r.id)).toEqual([ids[1], ids[0]]);

    const first = await list({ limit: 2 });
    expect(first.body.reservations).toHaveLength(2);
    expect(first.body.next_cursor).toEqual(expect.any(String));
    const second = await list({ limit: 2, cursor: first.body.next_cursor });
    expect(second.body.reservations.map((r: any) => r.id)).toEqual([ids[0]]);
    expect(second.body.next_cursor).toBeUndefined();

    expect((await list({ updated_since: new Date(Date.now() + 3600_000).toISOString() })).body.reservations).toEqual([]);
    expect((await list({ limit: 0 })).body.error).toBe('invalid_limit');
    expect((await list({ from: '1.12' })).body.error).toBe('invalid_date');
    expect((await list({ status: 'LOST' })).body.error).toBe('invalid_status');
  });

  it('keeps other venues out', async () => {
    expect((await list({}, other.ownerToken)).status).toBe(403);
    expect((await api('GET', '/api/v1/restaurant/reservations', { token: other.ownerToken })).body.reservations.every((r: any) => r.venue_id === other.venueId)).toBe(true);
  });

  it('tells "I am coming" from a guest at the table (seated_at)', async () => {
    await api('POST', `/api/v1/reservations/${ids[1]}/confirm-arrival`, { token: guests[1].token, body: {} });
    const coming = (await list()).body.reservations.find((r: any) => r.id === ids[1]);
    expect(coming).toMatchObject({ status: 'CHECKED_IN', arrival_confirmed_at: expect.any(String) });
    expect(coming.seated_at).toBeUndefined();

    // Seating needs a start today within 3 h (the venue is open 10:00–22:00).
    const avail = await api('GET', '/api/v1/availability', { query: { date: chisinauDate(0), guests: 2, limit: 12 } });
    const slot = avail.body.venues.find((v: any) => v.venue_id === venue.venueId)?.slots?.[0];
    if (!slot || new Date(slot.starts_at).getTime() > Date.now() + 3 * 3600_000) return;
    const walkIn = await newGuest('list-today');
    const today = await api('POST', '/api/v1/reservations', { token: walkIn.token, body: { venue_id: venue.venueId, table_id: slot.table_id, guests: 2, reserved_for: slot.starts_at } });
    await api('POST', `/api/v1/restaurant/reservations/${today.body.reservation.id}/seat`, { token: venue.ownerToken });
    expect((await list()).body.reservations.find((r: any) => r.id === today.body.reservation.id).seated_at).toEqual(expect.any(String));
  });
});
