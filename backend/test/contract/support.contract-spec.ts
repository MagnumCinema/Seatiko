import { api, DEMO, localTime, login, newGuest, publishedVenue } from './client.js';

// TWENTY_PLAN T4: the site's support form instead of mailto.

describe('support requests (T4)', () => {
  it('takes a signed-in guest request about their booking and lists it', async () => {
    const venue = await publishedVenue();
    const guest = await newGuest('support');
    const booked = await api('POST', '/api/v1/reservations', { token: guest.token, body: { venue_id: venue.venueId, table_id: venue.tables[0].id, guests: 2, reserved_for: localTime(1, '18:00') } });
    const reservationId = booked.body.reservation.id;
    const res = await api('POST', '/api/v1/support', {
      token: guest.token,
      body: { topic: 'BOOKING', message: 'Хочу перенести бронь на час позже', reservation_id: reservationId, page_url: '/account', locale: 'ru' },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.support_request).toMatchObject({ topic: 'BOOKING', status: 'NEW', email: guest.email, venue_id: venue.venueId, reservation_id: reservationId });

    const mine = await api('GET', '/api/v1/me/support', { token: guest.token });
    expect(mine.body.support_requests.map((r: any) => r.id)).toEqual([res.body.support_request.id]);
    const admin = await login(DEMO.admin.email, DEMO.admin.password);
    const all = await api('GET', '/api/v1/admin/support', { token: admin });
    expect(all.body.support_requests.some((r: any) => r.id === res.body.support_request.id)).toBe(true);
    expect((await api('GET', '/api/v1/admin/support', { token: guest.token })).status).toBe(403);
  });

  it('keeps people to their own bookings and checks the form', async () => {
    const venue = await publishedVenue();
    const owner = await newGuest('support-owner');
    const other = await newGuest('support-other');
    const booked = await api('POST', '/api/v1/reservations', { token: owner.token, body: { venue_id: venue.venueId, table_id: venue.tables[1].id, guests: 2, reserved_for: localTime(1, '20:00') } });
    const send = (token: string, body: Record<string, unknown>) => api('POST', '/api/v1/support', { token, body });
    expect((await send(other.token, { topic: 'BOOKING', message: 'Чужая бронь, проверяю доступ', reservation_id: booked.body.reservation.id })).status).toBe(403);
    expect((await send(other.token, { topic: 'BOOKING', message: 'коротко' })).body.error).toBe('message_too_short');
    expect((await send(other.token, { topic: 'SPAM', message: 'Неизвестная тема обращения' })).body.error).toBe('invalid_topic');
    expect((await send(other.token, { topic: 'VENUE', message: 'Вопрос по несуществующему месту', venue_id: 'venue-missing' })).body.error).toBe('venue_not_found');
  });

  it('takes a visitor request with an e-mail to answer to', async () => {
    const res = await api('POST', '/api/v1/public/support', { body: { topic: 'OTHER', message: 'Как добавить мой ресторан в Seatiko?', email: 'visitor@contract.test', name: 'Ion' } });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.support_request).toMatchObject({ status: 'NEW', email: 'visitor@contract.test' });
    expect((await api('POST', '/api/v1/public/support', { body: { topic: 'OTHER', message: 'Без адреса для ответа' } })).body.error).toBe('invalid_email');
  });
});
