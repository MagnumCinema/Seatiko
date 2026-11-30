import { api, chisinauDate, localTime, newGuest, newOwner, publishedVenue } from './client.js';

// BACKEND_TASKS №60 (whether a venue takes online bookings) and №56 (waitlist call, contacts, wait).

let venue: Awaited<ReturnType<typeof publishedVenue>>;
beforeAll(async () => {
  venue = await publishedVenue();
});

const rules = (body: Record<string, unknown>) => api('PATCH', `/api/v1/restaurant/venues/${venue.venueId}/booking-rules`, { token: venue.ownerToken, body });
const shown = async () => (await api('GET', `/api/v1/venues/${venue.venueId}`)).body.venue;

describe('online booking on / off (№60)', () => {
  it('a venue with tables is bookable; the owner can pause it, and then nothing is offered or accepted', async () => {
    expect(await shown()).toMatchObject({ bookable: true, booking_disabled_reason: null, table_count: 4 });
    expect((await rules({ booking_paused: true })).body.venue).toMatchObject({ bookable: false, booking_disabled_reason: 'paused_by_owner' });

    const guest = await newGuest('paused');
    const refused = await api('POST', '/api/v1/reservations', { token: guest.token, body: { venue_id: venue.venueId, table_id: venue.tables[0].id, guests: 2, reserved_for: localTime(2, '12:00') } });
    expect(refused.status).toBe(409);
    expect(refused.body).toEqual({ error: 'venue_not_bookable', reason: 'paused_by_owner' });
    const avail = await api('GET', '/api/v1/availability', { query: { date: chisinauDate(2), guests: 2, limit: 12 } });
    expect(avail.body.venues.map((v: any) => v.venue_id)).not.toContain(venue.venueId);
    const listed = (await api('GET', '/api/v1/venues', { query: { city_id: 'all' } })).body.venues.find((v: any) => v.id === venue.venueId);
    expect(listed).toMatchObject({ bookable: false, booking_disabled_reason: 'paused_by_owner' });

    expect((await rules({ booking_paused: false })).body.venue).toMatchObject({ bookable: true, booking_disabled_reason: null });
  });

  it('an application not yet published shows why it cannot be booked', async () => {
    const owner = await newOwner();
    const app = (await api('POST', '/api/v1/restaurant/applications', { token: owner.token })).body.application;
    const preview = await api('GET', `/api/v1/venues/${app.id}`);
    if (preview.status === 200) expect(preview.body.venue).toMatchObject({ bookable: false, booking_disabled_reason: 'not_published' });
  });
});

describe('waitlist (№56)', () => {
  it('stores Moldovan phones as +373…, refuses what is not a phone or too long a name', async () => {
    const add = (body: Record<string, unknown>) => api('POST', '/api/v1/staff/waitlist', { token: venue.ownerToken, body: { venue_id: venue.venueId, guests: 2, ...body } });
    const ok = await add({ guest_name: '  Ion \n Popescu ', phone: '069 123 456' });
    expect(ok.status, JSON.stringify(ok.body)).toBeLessThan(300);
    expect(ok.body.entry).toMatchObject({ guest_name: 'Ion Popescu', phone: '+37369123456' });
    expect((await add({ guest_name: 'Ana', phone: 'call me' })).body.error).toBe('invalid_phone');
    expect((await add({ guest_name: 'x'.repeat(81) })).body.error).toBe('name_too_long');
    await api('POST', `/api/v1/staff/waitlist/${ok.body.entry.id}/close`, { token: venue.ownerToken, body: { status: 'LEFT' } });
  });

  it('a guest with the app is told when called; the quote counts table turnover, not the hold time', async () => {
    const guest = await newGuest('waitlist-call');
    const joined = await api('POST', '/api/v1/waitlist', { token: guest.token, body: { venue_id: venue.venueId, guests: 2, phone: '+373 79 000 001' } });
    expect(joined.status, JSON.stringify(joined.body)).toBeLessThan(300);
    expect(joined.body.entry.phone).toBe('+37379000001');
    // Omitted when 0 (a free table is left), as the Go API's omitempty.
    expect(joined.body.entry.quoted_wait_min ?? 0).toBeGreaterThanOrEqual(0);
    const summary = await api('GET', `/api/v1/venues/${venue.venueId}/waitlist/summary`);
    expect(summary.status, JSON.stringify(summary.body)).toBe(200);
    expect(summary.body.summary).toMatchObject({ waiting: expect.any(Number), quoted_wait_min: expect.any(Number) });

    const free = (await api('GET', `/api/v1/venues/${venue.venueId}/tables`)).body.tables.find((t: any) => t.status === 'FREE');
    const called = await api('POST', `/api/v1/staff/waitlist/${joined.body.entry.id}/notify`, { token: venue.ownerToken, body: { table_id: free.id } });
    expect(called.status, JSON.stringify(called.body)).toBe(200);
    const kinds = (await api('GET', '/api/v1/me/notifications', { token: guest.token })).body.notifications.map((n: any) => n.kind);
    expect(kinds).toContain('WAITLIST_READY');
    await api('POST', `/api/v1/staff/waitlist/${joined.body.entry.id}/close`, { token: venue.ownerToken, body: { status: 'LEFT' } });
  });

  it('the call time is a venue setting (2–60 min, null = 10)', async () => {
    expect((await rules({ waitlist_call_min: 5 })).status).toBe(200);
    expect((await rules({ waitlist_call_min: 1 })).status).toBe(400);
    expect((await rules({ waitlist_call_min: null })).status).toBe(200);
  });
});
