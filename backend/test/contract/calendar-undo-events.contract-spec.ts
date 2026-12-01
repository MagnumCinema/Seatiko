import { api, chisinauDate, freeSlot, localTime, newGuest, publishedVenue } from './client.js';

// BACKEND_TASKS №63 (undo a cancellation), №64 (banquet duration and formats), №65 (booking calendar,
// schedule for some days). The venue is open "Пн–Вс 10:00–22:00".

let venue: Awaited<ReturnType<typeof publishedVenue>>;
beforeAll(async () => {
  venue = await publishedVenue();
});

describe('undo a cancellation (№63)', () => {
  it('the guest gets 30 s to bring the booking back, with its status', async () => {
    const guest = await newGuest('undo');
    const slot = await freeSlot(venue.venueId, 2);
    const r = (await api('POST', '/api/v1/reservations', { token: guest.token, body: { venue_id: venue.venueId, table_id: slot.table_id, guests: 2, reserved_for: slot.starts_at } })).body.reservation;
    const cancelled = await api('POST', `/api/v1/reservations/${r.id}/cancel`, { token: guest.token });
    expect(cancelled.body.reservation.status).toBe('CANCELLED');
    const undoUntil = new Date(cancelled.body.reservation.undo_until).getTime();
    expect(undoUntil).toBeGreaterThan(Date.now() + 20_000);
    expect(undoUntil).toBeLessThanOrEqual(Date.now() + 31_000);

    const restored = await api('POST', `/api/v1/reservations/${r.id}/restore`, { token: guest.token });
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    expect(restored.body.reservation).toMatchObject({ id: r.id, status: 'CONFIRMED' });
    expect(restored.body.reservation.cancelled_by).toBeUndefined();
    // It holds its table again.
    const rival = await newGuest('undo-rival');
    expect((await api('POST', '/api/v1/reservations', { token: rival.token, body: { venue_id: venue.venueId, table_id: slot.table_id, guests: 2, reserved_for: slot.starts_at } })).body.error).toBe('table_not_free');
    // Nothing to undo on a live booking.
    expect((await api('POST', `/api/v1/reservations/${r.id}/restore`, { token: guest.token })).status).toBe(409);
  });

  it('slot_taken when someone booked the table meanwhile', async () => {
    const guest = await newGuest('undo-taken');
    const slot = await freeSlot(venue.venueId, 3);
    const r = (await api('POST', '/api/v1/reservations', { token: guest.token, body: { venue_id: venue.venueId, table_id: slot.table_id, guests: 2, reserved_for: slot.starts_at } })).body.reservation;
    await api('POST', `/api/v1/reservations/${r.id}/cancel`, { token: guest.token });
    const other = await newGuest('undo-other');
    expect((await api('POST', '/api/v1/reservations', { token: other.token, body: { venue_id: venue.venueId, table_id: slot.table_id, guests: 2, reserved_for: slot.starts_at } })).status).toBe(201);
    expect((await api('POST', `/api/v1/reservations/${r.id}/restore`, { token: guest.token })).body.error).toBe('slot_taken');
  });
});

describe('banquet requests (№64)', () => {
  const inquiry = (token: string, body: Record<string, unknown>) =>
    api('POST', '/api/v1/event-inquiries', {
      token,
      body: { venue_id: venue.venueId, guest_count: 30, contact_method: 'phone', contact_phone: '+37369000003', contact_name: 'Ana', ...body },
    });

  it('keeps the duration and the new formats; unknown formats become other', async () => {
    const guest = await newGuest('banquet');
    const wedding = await inquiry(guest.token, { event_type: 'wedding', duration_min: 300, preferred_date: localTime(20, '16:00') });
    expect(wedding.status, JSON.stringify(wedding.body)).toBeLessThan(300);
    expect(wedding.body.inquiry).toMatchObject({ event_type: 'wedding', duration_min: 300 });
    expect((await inquiry(guest.token, { event_type: 'business_lunch', preferred_date: localTime(20, '13:00') })).body.inquiry.event_type).toBe('business_lunch');
    expect((await inquiry(guest.token, { event_type: 'yacht party', preferred_date: localTime(21, '13:00') })).body.inquiry.event_type).toBe('other');
    expect((await api('GET', '/api/v1/event-inquiries', { token: guest.token })).body.inquiries.some((q: any) => q.duration_min === 300)).toBe(true);
  });

  it('refuses a time the venue is closed or an event that would end after closing', async () => {
    const guest = await newGuest('banquet-time');
    expect((await inquiry(guest.token, { event_type: 'birthday', preferred_date: localTime(20, '03:00') })).body).toEqual({ error: 'invalid_time', reason: 'closed' });
    expect((await inquiry(guest.token, { event_type: 'birthday', duration_min: 300, preferred_date: localTime(20, '19:00') })).body.error).toBe('invalid_time');
    expect((await inquiry(guest.token, { event_type: 'birthday', duration_min: 30, preferred_date: localTime(20, '13:00') })).body.error).toBe('invalid_duration');
  });
});

describe('booking calendar (№65)', () => {
  it('says for each day whether it opens and whether a table is free', async () => {
    const res = await api('GET', `/api/v1/venues/${venue.venueId}/availability/days`, { query: { from: chisinauDate(1), to: chisinauDate(9), guests: 2 } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.days).toHaveLength(9);
    expect(res.body.days[0]).toMatchObject({ date: chisinauDate(1), open: true, has_free: true });
    // Past the 7 bookable days nothing is free.
    expect(res.body.days.at(-1)).toMatchObject({ open: true, has_free: false });
    expect((await api('GET', `/api/v1/venues/${venue.venueId}/availability/days`, { query: { from: chisinauDate(0), to: chisinauDate(80) } })).body.error).toBe('invalid_range');
  });

  it('the schedule answers for chosen days only', async () => {
    const guest = await newGuest('board');
    const slot = await freeSlot(venue.venueId, 4);
    await api('POST', '/api/v1/reservations', { token: guest.token, body: { venue_id: venue.venueId, table_id: slot.table_id, guests: 2, reserved_for: slot.starts_at } });
    const day4 = await api('GET', `/api/v1/venues/${venue.venueId}/schedule`, { query: { from: chisinauDate(4), to: chisinauDate(4) } });
    expect(day4.body.slots.some((s: any) => new Date(s.starts_at).getTime() === new Date(slot.starts_at).getTime())).toBe(true);
    const day5 = await api('GET', `/api/v1/venues/${venue.venueId}/schedule`, { query: { from: chisinauDate(5), to: chisinauDate(5) } });
    expect(day5.body.slots.some((s: any) => new Date(s.starts_at).getTime() === new Date(slot.starts_at).getTime())).toBe(false);
  });
});
