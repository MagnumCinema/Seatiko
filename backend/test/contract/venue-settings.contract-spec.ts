import { api, chisinauDate, DEMO, localTime, login, newGuest, newOwner, pngBlob, publishedVenue, VENUE_PROFILE } from './client.js';

// BACKEND_TASKS №39 (booking window, notice, party size per venue), №40 (turnover buffer),
// №41 (late cancellations and no-shows). The venue is open "Пн–Вс 10:00–22:00", tables of 2, 4, 4, 6 seats.

let venue: Awaited<ReturnType<typeof publishedVenue>>;
beforeAll(async () => {
  venue = await publishedVenue();
});

const rules = (body: Record<string, unknown>) => api('PATCH', `/api/v1/restaurant/venues/${venue.venueId}/booking-rules`, { token: venue.ownerToken, body });
const book = (token: string, body: Record<string, unknown>) => api('POST', '/api/v1/reservations', { token, body: { venue_id: venue.venueId, guests: 2, ...body } });

describe('venue booking settings (№39)', () => {
  it('shows the values in force: Seatiko defaults until the owner sets them', async () => {
    const v = (await api('GET', `/api/v1/venues/${venue.venueId}`)).body.venue;
    expect(v).toMatchObject({ booking_horizon_days: 7, min_notice_min: 15, min_party_size: 1, max_party_size: 16, turnover_buffer_min: 0, free_cancel_before_min: 120 });
    expect((await rules({ booking_horizon_days: 0 })).status).toBe(400);
    expect((await rules({ min_party_size: 6, max_party_size: 4 })).status).toBe(400);
  });

  it('a booking deposit waits for online payments (№41, №6)', async () => {
    expect((await api('GET', `/api/v1/venues/${venue.venueId}`)).body.venue.deposit_amount).toBe(0);
    const on = await rules({ deposit_amount: 200 });
    expect(on.status).toBe(409);
    expect(on.body.error).toBe('provider_unavailable');
    expect((await rules({ deposit_amount: -5 })).status).toBe(400);
    expect((await rules({ deposit_amount: 0 })).status).toBe(200);
  });

  it('a longer window opens later days; a larger party than the venue books is sent to a banquet request', async () => {
    const guest = await newGuest('settings-far');
    expect((await book(guest.token, { table_id: venue.tables[0].id, reserved_for: localTime(10, '13:00') })).body).toMatchObject({ error: 'invalid_time', reason: 'too_far' });
    await rules({ booking_horizon_days: 14, max_party_size: 6 });
    const far = await book(guest.token, { table_id: venue.tables[0].id, reserved_for: localTime(10, '13:00') });
    expect(far.status, JSON.stringify(far.body)).toBe(201);
    await api('POST', `/api/v1/reservations/${far.body.reservation.id}/cancel`, { token: guest.token });

    const big = await newGuest('settings-big');
    const refused = await book(big.token, { table_ids: [venue.tables[2].id, venue.tables[3].id], guests: 8, reserved_for: localTime(2, '13:00') });
    expect(refused.body).toEqual({ error: 'party_too_large', max_party_size: 6 });
    const avail = await api('GET', '/api/v1/availability', { query: { date: chisinauDate(2), guests: 8, limit: 4 } });
    expect(avail.body.venues.find((v: any) => v.venue_id === venue.venueId)).toMatchObject({ too_many_guests: true, slots: [] });
    await rules({ booking_horizon_days: null, max_party_size: null });
  });

  it('a table must seat the whole party', async () => {
    const guest = await newGuest('settings-seats');
    const two = venue.tables.find((t: any) => t.seats === 2);
    expect((await book(guest.token, { table_id: two.id, guests: 5, reserved_for: localTime(2, '15:00') })).body.error).toBe('not_enough_seats');
  });
});

describe('turnover buffer (№40)', () => {
  it('keeps the table after a booking for clearing', async () => {
    await rules({ turnover_buffer_min: 30 });
    const table = venue.tables[1];
    const first = await book((await newGuest('buffer-1')).token, { table_id: table.id, reserved_for: localTime(3, '12:00'), duration_min: 90 });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    // 12:00 + 1.5 h = 13:30; the buffer keeps the table until 14:00.
    expect((await book((await newGuest('buffer-2')).token, { table_id: table.id, reserved_for: localTime(3, '13:30') })).body.error).toBe('table_not_free');
    expect((await book((await newGuest('buffer-3')).token, { table_id: table.id, reserved_for: localTime(3, '14:00') })).status).toBe(201);
    await rules({ turnover_buffer_min: null });
  });
});

describe('late cancellations and no-shows (№41)', () => {
  it('a cancellation inside free_cancel_before_min is late; the owner sees it and the guest record', async () => {
    await rules({ free_cancel_before_min: 2880 });
    const guest = await newGuest('late-cancel');
    const r = await book(guest.token, { table_id: venue.tables[0].id, reserved_for: localTime(1, '18:00') });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const cancelled = await api('POST', `/api/v1/reservations/${r.body.reservation.id}/cancel`, { token: guest.token });
    expect(cancelled.body.reservation).toMatchObject({ status: 'CANCELLED', cancelled_late: true });
    const mine = (await api('GET', '/api/v1/me', { token: guest.token })).body;
    expect((mine.user ?? mine).reliability).toEqual({ no_shows: 0, late_cancellations: 1, warning: false });
    const list = (await api('GET', '/api/v1/restaurant/reservations', { token: venue.ownerToken })).body.reservations;
    expect(list.find((x: any) => x.id === r.body.reservation.id)).toMatchObject({ cancelled_late: true, guest_no_shows: 0, guest_late_cancellations: 1 });
    await rules({ free_cancel_before_min: null });
  });

  it('defaults: after 3 no-shows need confirmation; the API shows the values in force', async () => {
    const v = (await api('GET', `/api/v1/venues/${venue.venueId}`)).body.venue;
    expect(v).toMatchObject({ no_show_limit: 3, no_show_limit_action: 'confirm' });
  });

  it('no_show_limit 0 is rejected (use action off); 1 is accepted', async () => {
    expect((await rules({ no_show_limit: 0 })).status).toBe(400);
    const ok = await rules({ no_show_limit: 1, no_show_limit_action: 'confirm' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.venue).toMatchObject({ no_show_limit: 1, no_show_limit_action: 'confirm' });
    await rules({ no_show_limit: null, no_show_limit_action: null });
  });

  it('off: no restriction', async () => {
    await rules({ no_show_limit: 1, no_show_limit_action: 'off' });
    const guest = await newGuest('noshow-off');
    const r = await book(guest.token, { table_id: venue.tables[0].id, reserved_for: localTime(2, '14:00') });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.reservation.status).toBe('CONFIRMED');
    await api('POST', `/api/v1/reservations/${r.body.reservation.id}/cancel`, { token: guest.token });
    await rules({ no_show_limit: null, no_show_limit_action: null });
  });

  it('staff PHONE booking skips the no-show policy even when the venue would block', async () => {
    await rules({ no_show_limit: 1, no_show_limit_action: 'block' });
    // Owner is a staff actor; PHONE source would otherwise run the policy on their account.
    const r = await api('POST', '/api/v1/reservations', {
      token: venue.ownerToken,
      body: { venue_id: venue.venueId, table_id: venue.tables[2].id, guests: 2, reserved_for: localTime(2, '16:00'), source: 'PHONE' },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.reservation.status).toBe('CONFIRMED');
    await api('POST', `/api/v1/restaurant/reservations/${r.body.reservation.id}/cancel`, { token: venue.ownerToken, body: { reason: 'тест' } });
    await rules({ no_show_limit: null, no_show_limit_action: null });
  });
});

describe('booking rules of an unpublished venue (№37)', () => {
  it('saves them in the draft, shows them in the preview and publishes them', async () => {
    const owner = await newOwner();
    const appId = (await api('POST', '/api/v1/restaurant/applications', { token: owner.token })).body.application.id;
    const rules = `/api/v1/restaurant/venues/${appId}/booking-rules`;
    const saved = await api('PATCH', rules, { token: owner.token, body: { hold_minutes: 25, min_notice_min: 120, allow_preorder: true } });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.venue).toMatchObject({ hold_minutes: 25, min_notice_min: 120, allow_preorder: true });
    expect((await api('PATCH', rules, { token: owner.token, body: { visit_duration_min: 30, max_visit_duration_min: 20 } })).status).toBe(400);
    expect((await api('PATCH', rules, { token: (await newOwner()).token, body: { hold_minutes: 5 } })).status).toBe(403);
    expect((await api('GET', `/api/v1/venues/${appId}`)).body.venue).toMatchObject({ hold_minutes: 25, min_notice_min: 120 });

    // Publication carries them over.
    const admin = await login(DEMO.admin.email, DEMO.admin.password);
    await api('PATCH', `/api/v1/restaurant/applications/${appId}`, { token: owner.token, body: VENUE_PROFILE });
    const form = new FormData();
    form.append('photo', pngBlob(), 'front.png');
    await api('POST', `/api/v1/restaurant/applications/${appId}/photos`, { token: owner.token, form });
    await api('POST', `/api/v1/restaurant/applications/${appId}/submit`, { token: owner.token });
    for (const status of ['UNDER_REVIEW', 'APPROVED']) await api('POST', `/api/v1/admin/applications/${appId}/review`, { token: admin, body: { status } });
    const venueId = (await api('POST', `/api/v1/admin/applications/${appId}/publish`, { token: admin })).body.venue_id;
    expect((await api('GET', `/api/v1/venues/${venueId}`)).body.venue).toMatchObject({ hold_minutes: 25, min_notice_min: 120, allow_preorder: true });
  });
});
