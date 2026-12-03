import { api, chisinauDate, localTime, newGuest, newOwner, publishedVenue } from './client.js';

// BACKEND_TASKS №22 (the venue cancels, seats, marks a no-show) and №54 (staff set a table's
// state), plus the live table state they rely on. The venue is open "Пн–Вс 10:00–22:00".

let venue: Awaited<ReturnType<typeof publishedVenue>>;
beforeAll(async () => {
  venue = await publishedVenue();
});

const owner = () => venue.ownerToken;
const tableNow = async (id: string) => (await api('GET', `/api/v1/venues/${venue.venueId}/tables`)).body.tables.find((t: any) => t.id === id);
const book = async (token: string, tableId: string, reservedFor: string) => {
  const res = await api('POST', '/api/v1/reservations', { token, body: { venue_id: venue.venueId, table_id: tableId, guests: 2, reserved_for: reservedFor } });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.reservation;
};

describe('the venue cancels a booking (№22)', () => {
  it('with a reason the guest sees; the table and the guest learn it', async () => {
    const guest = await newGuest('venue-cancel');
    const table = venue.tables[0];
    const r = await book(guest.token, table.id, localTime(2, '13:00'));

    const noReason = await api('POST', `/api/v1/restaurant/reservations/${r.id}/cancel`, { token: owner(), body: { reason: '  ' } });
    expect(noReason.body.error).toBe('reason_required');
    const stranger = await newOwner();
    expect((await api('POST', `/api/v1/restaurant/reservations/${r.id}/cancel`, { token: stranger.token, body: { reason: 'x' } })).status).toBe(403);

    const cancelled = await api('POST', `/api/v1/restaurant/reservations/${r.id}/cancel`, { token: owner(), body: { reason: 'Закрыто на спецобслуживание' } });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(cancelled.body.reservation).toMatchObject({ status: 'CANCELLED', cancelled_by: 'venue', cancel_reason: 'Закрыто на спецобслуживание' });
    // The slot is free again: another guest can book it.
    expect((await book((await newGuest('venue-cancel-next')).token, table.id, localTime(2, '13:00'))).status).toBe('CONFIRMED');
    const notes = await api('GET', '/api/v1/me/notifications', { token: guest.token });
    expect(notes.body.notifications.map((n: any) => n.kind)).toContain('RESERVATION_CANCELLED');
    expect((await api('POST', `/api/v1/restaurant/reservations/${r.id}/cancel`, { token: owner(), body: { reason: 'again' } })).status).toBe(409);
  });
});

describe('seat and no-show (№22)', () => {
  it('a no-show cannot be marked before the booking time; seating waits until 3 h before', async () => {
    const guest = await newGuest('venue-early');
    const r = await book(guest.token, venue.tables[1].id, localTime(3, '19:00'));
    expect((await api('POST', `/api/v1/restaurant/reservations/${r.id}/no-show`, { token: owner() })).body.error).toBe('too_early');
    expect((await api('POST', `/api/v1/restaurant/reservations/${r.id}/seat`, { token: owner() })).body.error).toBe('too_early');
  });

  it('seats a guest who came without the QR, when the booking is today and soon', async () => {
    const guest = await newGuest('venue-seat');
    const avail = await api('GET', '/api/v1/availability', { query: { date: chisinauDate(0), guests: 2, limit: 12 } });
    const slot = avail.body.venues.find((v: any) => v.venue_id === venue.venueId)?.slots?.[0];
    // Only when the venue still has a start today within 3 h (it is open 10:00–22:00).
    if (!slot || new Date(slot.starts_at).getTime() > Date.now() + 3 * 3600_000) return;
    const r = await book(guest.token, slot.table_id, slot.starts_at);
    const seated = await api('POST', `/api/v1/restaurant/reservations/${r.id}/seat`, { token: owner() });
    expect(seated.status, JSON.stringify(seated.body)).toBe(200);
    expect(seated.body.reservation.status).toBe('CHECKED_IN');
    expect(await tableNow(slot.table_id)).toMatchObject({ status: 'OCCUPIED', reservation_id: r.id });
    expect((await api('POST', `/api/v1/restaurant/reservations/${r.id}/no-show`, { token: owner() })).status).toBe(409);
    // The staff free the table: the guest left, the table is free again.
    const freed = await api('POST', `/api/v1/staff/tables/${slot.table_id}/status`, { token: owner(), body: { status: 'FREE' } });
    expect(freed.body.table.status).toBe('FREE');
  });
});

describe('live table state (№43)', () => {
  it('a booking days ahead leaves the table free now; a walk-in learns when to leave for the next booking', async () => {
    const table = venue.tables[2];
    const later = await book((await newGuest('far')).token, table.id, localTime(4, '12:00'));
    // Moving a later booking does not touch the table now either.
    expect((await tableNow(table.id)).status).toBe('FREE');
    const walkIn = await newGuest('walk-in');
    const scan = await api('POST', '/api/v1/sessions/qr', { token: walkIn.token, body: { venue_id: venue.venueId, table_id: table.id, token: table.qr_token } });
    expect(scan.status, JSON.stringify(scan.body)).toBe(201);
    // release_before_min is 15 at this venue: leave by 11:45 that day.
    expect(new Date(scan.body.session.release_by).getTime()).toBe(new Date(localTime(4, '12:00')).getTime() - 15 * 60_000);
    expect(scan.body.session.reservation_id).toBeUndefined();
    await api('POST', `/api/v1/sessions/${scan.body.session.id}/close`, { token: walkIn.token });
    await api('POST', `/api/v1/restaurant/reservations/${later.id}/cancel`, { token: owner(), body: { reason: 'тест' } });
  });

  it('a booked guest scanning their free table early is checked in to their booking', async () => {
    const avail = await api('GET', '/api/v1/availability', { query: { date: chisinauDate(0), guests: 2, limit: 12 } });
    const slots = avail.body.venues.find((v: any) => v.venue_id === venue.venueId)?.slots ?? [];
    // Needs a start today more than release_before_min ahead (the table still free now).
    const slot = slots.find((x: any) => new Date(x.starts_at).getTime() > Date.now() + 30 * 60_000 && new Date(x.starts_at).getTime() < Date.now() + 11 * 3600_000);
    if (!slot) return;
    const guest = await newGuest('early');
    const r = await book(guest.token, slot.table_id, slot.starts_at);
    const qr = (await api('GET', `/api/v1/restaurant/venues/${venue.venueId}/qr`, { token: owner() })).body.tables.find((t: any) => t.id === slot.table_id);
    const scan = await api('POST', '/api/v1/sessions/qr', { token: guest.token, body: { venue_id: venue.venueId, table_id: slot.table_id, token: qr.qr_token } });
    expect(scan.status, JSON.stringify(scan.body)).toBe(201);
    expect(scan.body.session.reservation_id).toBe(r.id);
    await api('POST', `/api/v1/staff/tables/${slot.table_id}/status`, { token: owner(), body: { status: 'FREE' } });
  });
});

describe('staff set a table (№54)', () => {
  it('walk-in, cleaning, free; closes the session of a guest who left', async () => {
    const table = venue.tables[3];
    const set = (status: string) => api('POST', `/api/v1/staff/tables/${table.id}/status`, { token: owner(), body: { status } });
    expect((await set('BROKEN')).body.error).toBe('invalid_status');
    expect((await set('OCCUPIED')).body.table.status).toBe('OCCUPIED');
    expect((await set('CLEANING')).body.table.status).toBe('CLEANING');
    expect((await set('FREE')).body.table.status).toBe('FREE');

    const guest = await newGuest('left');
    const scan = await api('POST', '/api/v1/sessions/qr', { token: guest.token, body: { venue_id: venue.venueId, table_id: table.id, token: table.qr_token } });
    expect(scan.status, JSON.stringify(scan.body)).toBe(201);
    expect((await set('FREE')).body.table.status).toBe('FREE');
    expect((await api('GET', `/api/v1/sessions/${scan.body.session.id}`, { token: guest.token })).body.session.status).toBe('CLOSED');

    const stranger = await newOwner();
    expect((await api('POST', `/api/v1/staff/tables/${table.id}/status`, { token: stranger.token, body: { status: 'FREE' } })).status).toBe(403);
  });

  it('a table the waitlist called a guest to cannot be given to someone else', async () => {
    const table = venue.tables[3];
    const entry = await api('POST', '/api/v1/staff/waitlist', { token: owner(), body: { venue_id: venue.venueId, guest_name: 'Ион', phone: '+37369000002', guests: 2 } });
    expect(entry.status, JSON.stringify(entry.body)).toBeLessThan(300);
    const called = await api('POST', `/api/v1/staff/waitlist/${entry.body.entry.id}/notify`, { token: owner(), body: { table_id: table.id } });
    expect(called.status, JSON.stringify(called.body)).toBe(200);
    const taken = await api('POST', `/api/v1/staff/tables/${table.id}/status`, { token: owner(), body: { status: 'OCCUPIED' } });
    expect(taken.body.error).toBe('table_held');
    await api('POST', `/api/v1/staff/waitlist/${entry.body.entry.id}/close`, { token: owner(), body: { status: 'LEFT' } });
    expect((await tableNow(table.id)).status).toBe('FREE');
  });
});

describe('manual confirmation (№22: confirm / decline)', () => {
  const rules = (body: Record<string, unknown>) => api('PATCH', `/api/v1/restaurant/venues/${venue.venueId}/booking-rules`, { token: owner(), body });

  it('large parties wait for the venue, which confirms or declines; small ones are confirmed at once', async () => {
    expect((await rules({ confirm_min_guests: 4 })).body.venue.confirm_min_guests).toBe(4);
    const big = await newGuest('pending-big');
    const table = venue.tables.find((t: any) => t.seats >= 4);
    const pending = await api('POST', '/api/v1/reservations', { token: big.token, body: { venue_id: venue.venueId, table_id: table.id, guests: 4, reserved_for: localTime(5, '13:00') } });
    expect(pending.status, JSON.stringify(pending.body)).toBe(201);
    expect(pending.body.reservation.status).toBe('PENDING');
    // It holds the table meanwhile: nobody else gets that table at that time.
    const rival = await newGuest('pending-rival');
    const clash = await api('POST', '/api/v1/reservations', { token: rival.token, body: { venue_id: venue.venueId, table_id: table.id, guests: 2, reserved_for: localTime(5, '13:00') } });
    expect(clash.body.error).toBe('table_not_free');
    const confirmed = await api('POST', `/api/v1/restaurant/reservations/${pending.body.reservation.id}/confirm`, { token: owner() });
    expect(confirmed.body.reservation.status).toBe('CONFIRMED');
    expect((await api('POST', `/api/v1/restaurant/reservations/${pending.body.reservation.id}/confirm`, { token: owner() })).status).toBe(409);
    const notes = (await api('GET', '/api/v1/me/notifications', { token: big.token })).body.notifications.map((n: any) => n.kind);
    expect(notes).toContain('RESERVATION_CONFIRMED');

    const other = await newGuest('pending-decline');
    const second = await api('POST', '/api/v1/reservations', { token: other.token, body: { venue_id: venue.venueId, table_id: table.id, guests: 4, reserved_for: localTime(5, '17:00') } });
    expect(second.body.reservation.status).toBe('PENDING');
    const declined = await api('POST', `/api/v1/restaurant/reservations/${second.body.reservation.id}/decline`, { token: owner(), body: { reason: 'Зал закрыт на банкет' } });
    expect(declined.body.reservation).toMatchObject({ status: 'CANCELLED', cancelled_by: 'venue', cancel_reason: 'Зал закрыт на банкет' });

    const small = await newGuest('pending-small');
    const two = await api('POST', '/api/v1/reservations', { token: small.token, body: { venue_id: venue.venueId, table_id: venue.tables[0].id, guests: 2, reserved_for: localTime(5, '12:00') } });
    expect(two.body.reservation.status).toBe('CONFIRMED');
    expect((await rules({ confirm_min_guests: null })).body.venue.confirm_min_guests).toBeNull();
  });
});

describe('bookings for the staff panel (№53)', () => {
  it('a waiter sees one venue day with the guests’ names, may seat but not mark a no-show', async () => {
    const waiter = await newGuest('waiter-53');
    const invited = await api('POST', `/api/v1/restaurant/venues/${venue.venueId}/staff/invite`, { token: owner(), body: { email: waiter.email, role: 'waiter' } });
    expect(invited.status, JSON.stringify(invited.body)).toBe(201);
    const guest = await newGuest('named-53');
    const day = await book(guest.token, venue.tables[3].id, localTime(5, '13:00'));
    const other = await book((await newGuest('other-53')).token, venue.tables[3].id, localTime(6, '13:00'));

    const list = await api('GET', '/api/v1/staff/reservations', { token: waiter.token, query: { venue_id: venue.venueId, day: chisinauDate(5) } });
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    const ids = list.body.reservations.map((r: any) => r.id);
    expect(ids).toContain(day.id);
    expect(ids).not.toContain(other.id);
    // Only bookings starting that venue day (other tests book the same day too).
    for (const r of list.body.reservations) expect(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Chisinau' }).format(new Date(r.reserved_for))).toBe(chisinauDate(5));
    const mine = list.body.reservations.find((r: any) => r.id === day.id);
    expect(mine).toMatchObject({ guest_name: 'Test Guest' });
    expect(mine.guest_phone).toBeUndefined();
    const all = await api('GET', '/api/v1/staff/reservations', { token: waiter.token, query: { venue_id: venue.venueId } });
    expect(all.body.reservations.map((r: any) => r.id)).toEqual(expect.arrayContaining([day.id, other.id]));
    expect((await api('GET', '/api/v1/staff/reservations', { token: waiter.token, query: { venue_id: venue.venueId, day: '5.12' } })).body.error).toBe('invalid_date');

    // The waiter's role has the tables: seating is theirs (too early here, not forbidden); a no-show is the manager's.
    expect((await api('POST', `/api/v1/restaurant/reservations/${day.id}/seat`, { token: waiter.token })).body.error).toBe('too_early');
    const noShow = await api('POST', `/api/v1/restaurant/reservations/${day.id}/no-show`, { token: waiter.token });
    expect(noShow.status).toBe(403);
    expect(noShow.body.error).toBe('permission_required');
  });
});
