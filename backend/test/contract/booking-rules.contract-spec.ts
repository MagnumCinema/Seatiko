import { api, chisinauDate, freeSlot, newGuest, publishedVenue } from './client.js';

// BACKEND_TASKS №38 (booking time checked on the server), №42 (0 is a value in booking rules),
// №66 (booking comment cleaned and limited). The test venue is open "Пн–Вс 10:00–22:00".

let venue: Awaited<ReturnType<typeof publishedVenue>>;
beforeAll(async () => {
  venue = await publishedVenue();
});

/** A venue-local time on a day from today, as an RFC 3339 instant (Chisinau is UTC+2 in winter, UTC+3 in summer). */
function localTime(daysFromToday: number, hhmm: string): string {
  const date = chisinauDate(daysFromToday);
  const probe = new Date(`${date}T12:00:00Z`);
  const offset = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Chisinau', timeZoneName: 'longOffset' })
    .formatToParts(probe)
    .find((p) => p.type === 'timeZoneName')!
    .value.replace('GMT', '');
  return new Date(`${date}T${hhmm}:00${offset || '+00:00'}`).toISOString();
}

const book = (token: string, body: Record<string, unknown>) =>
  api('POST', '/api/v1/reservations', { token, body: { venue_id: venue.venueId, table_id: venue.tables[0].id, guests: 2, ...body } });

describe('booking time (№38)', () => {
  it('refuses 03:17, the past, the next year and running past closing, with a reason', async () => {
    const { token } = await newGuest('time');
    const cases: Array<[string, string]> = [
      [localTime(1, '03:17'), 'closed'],
      [new Date(Date.now() - 3600_000).toISOString(), 'too_soon'],
      [localTime(400, '19:00'), 'too_far'],
      [localTime(8, '19:00'), 'too_far'],
      [localTime(1, '21:00'), 'closed'], // 21:00 + 1.5 h > 22:00
      [localTime(1, '19:17'), 'off_grid'],
    ];
    for (const [reservedFor, reason] of cases) {
      const res = await book(token, { reserved_for: reservedFor });
      expect(res.status, `${reservedFor} ${JSON.stringify(res.body)}`).toBe(400);
      expect(res.body).toEqual({ error: 'invalid_time', reason });
    }
  });

  it('accepts what /availability offers, and checks a moved booking again', async () => {
    const { token } = await newGuest('time-ok');
    const slot = await freeSlot(venue.venueId, 3);
    const created = await api('POST', '/api/v1/reservations', { token, body: { venue_id: venue.venueId, table_id: slot.table_id, guests: 2, reserved_for: slot.starts_at } });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.reservation.id;
    const moved = await api('PATCH', `/api/v1/reservations/${id}`, { token, body: { guests: 2, reserved_for: localTime(3, '04:00') } });
    expect(moved.status).toBe(400);
    expect(moved.body).toEqual({ error: 'invalid_time', reason: 'closed' });
    const notes = await api('PATCH', `/api/v1/reservations/${id}`, { token, body: { guests: 2, notes: 'у окна' } });
    expect(notes.status, JSON.stringify(notes.body)).toBe(200);
    await api('POST', `/api/v1/reservations/${id}/cancel`, { token });
  });

  it('a guest cannot skip the step by calling the booking a phone one', async () => {
    const { token } = await newGuest('time-phone');
    const res = await book(token, { reserved_for: localTime(1, '19:17'), source: 'PHONE' });
    expect(res.body).toEqual({ error: 'invalid_time', reason: 'off_grid' });
  });
});

describe('booking comment (№66)', () => {
  it('stores it cleaned and refuses more than 300 characters', async () => {
    const { token } = await newGuest('notes');
    const long = await book(token, { reserved_for: localTime(2, '12:00'), notes: 'x'.repeat(301) });
    expect(long.status).toBe(400);
    expect(long.body.error).toBe('notes_too_long');

    const slot = await freeSlot(venue.venueId, 2);
    const ok = await api('POST', '/api/v1/reservations', {
      token,
      body: { venue_id: venue.venueId, table_id: slot.table_id, guests: 2, reserved_for: slot.starts_at, notes: `  у окна\r\nдень рождения‮\u0000  ${' '.repeat(10)}` },
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.reservation.notes).toBe('у окна\nдень рождения');
    await api('POST', `/api/v1/reservations/${ok.body.reservation.id}/cancel`, { token });
  });
});

describe('booking rules: 0 is a value (№42)', () => {
  const rules = (body: Record<string, unknown>) => api('PATCH', `/api/v1/restaurant/venues/${venue.venueId}/booking-rules`, { token: venue.ownerToken, body });

  it('keeps 0 for the kitchen lead and for lateness when the table is not held', async () => {
    const zero = await rules({ hold_minutes: 0, max_late_arrival_min: 0, preorder_lead_min: 0 });
    expect(zero.status, JSON.stringify(zero.body)).toBe(200);
    expect(zero.body.venue).toMatchObject({ hold_minutes: 0, max_late_arrival_min: 0, preorder_lead_min: 0 });
    const shown = (await api('GET', `/api/v1/venues/${venue.venueId}`)).body.venue;
    expect(shown).toMatchObject({ max_late_arrival_min: 0, preorder_lead_min: 0 });
  });

  it('null goes back to the default (30), shown as the value in force', async () => {
    const reset = await rules({ hold_minutes: 15, max_late_arrival_min: null, preorder_lead_min: null });
    expect(reset.status, JSON.stringify(reset.body)).toBe(200);
    expect(reset.body.venue).toMatchObject({ hold_minutes: 15, max_late_arrival_min: 30, preorder_lead_min: 30 });
  });

  it('refuses lateness below the hold', async () => {
    expect((await rules({ hold_minutes: 15, max_late_arrival_min: 0 })).status).toBe(400);
  });
});
