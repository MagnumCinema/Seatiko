import { api, freeSlot, newGuest } from './client.js';

/** Book, check in, then the guest may leave one review (BACKEND_TASKS №61). */
async function visitedBooking(venueId = 'venue-1') {
  const guest = await newGuest('review');
  const slot = await freeSlot(venueId);
  const created = await api('POST', '/api/v1/reservations', {
    token: guest.token,
    body: { venue_id: venueId, table_id: slot.table_id, guests: 2, reserved_for: slot.starts_at },
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const checked = await api('POST', `/api/v1/reservations/${created.body.reservation.id}/confirm-arrival`, {
    token: guest.token,
    body: {},
  });
  expect(checked.status, JSON.stringify(checked.body)).toBe(200);
  expect(checked.body.reservation.status).toBe('CHECKED_IN');
  return { guest, reservation: checked.body.reservation as { id: string; venue_id: string } };
}

describe('venue reviews (№61)', () => {
  it('GET lists published reviews; POST needs a visit and allows one review per booking', async () => {
    const list = await api('GET', '/api/v1/venues/venue-1/reviews', { query: { limit: 5 } });
    expect(list.status).toBe(200);
    expect(Array.isArray(list.body.reviews)).toBe(true);

    const { guest, reservation } = await visitedBooking();
    const posted = await api('POST', `/api/v1/venues/${reservation.venue_id}/reviews`, {
      token: guest.token,
      body: { reservation_id: reservation.id, rating: 5, text: 'Всё понравилось', lang: 'ru' },
    });
    expect(posted.status, JSON.stringify(posted.body)).toBe(201);
    expect(posted.body.review).toMatchObject({
      rating: 5,
      text: 'Всё понравилось',
      lang: 'ru',
      verified_visit: true,
      source: 'seatiko',
      published_at: expect.any(String),
    });

    const again = await api('POST', `/api/v1/venues/${reservation.venue_id}/reviews`, {
      token: guest.token,
      body: { reservation_id: reservation.id, rating: 4, lang: 'ru' },
    });
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('review_exists');

    const bookings = await api('GET', '/api/v1/reservations', { token: guest.token });
    expect(bookings.status).toBe(200);
    const mine = bookings.body.reservations.find((r: { id: string }) => r.id === reservation.id);
    expect(mine.review).toMatchObject({ id: posted.body.review.id, rating: 5, text: 'Всё понравилось' });

    const after = await api('GET', `/api/v1/venues/${reservation.venue_id}/reviews`, { query: { lang: 'ru', limit: 20 } });
    expect(after.status).toBe(200);
    expect(after.body.reviews.some((r: { id: string }) => r.id === posted.body.review.id)).toBe(true);
  });

  it('refuses a review without a visit and without auth', async () => {
    const guest = await newGuest('noreview');
    const slot = await freeSlot('venue-1');
    const created = await api('POST', '/api/v1/reservations', {
      token: guest.token,
      body: { venue_id: 'venue-1', table_id: slot.table_id, guests: 2, reserved_for: slot.starts_at },
    });
    expect(created.status).toBe(201);
    const noVisit = await api('POST', '/api/v1/venues/venue-1/reviews', {
      token: guest.token,
      body: { reservation_id: created.body.reservation.id, rating: 5, lang: 'en' },
    });
    expect(noVisit.status).toBe(403);
    expect(noVisit.body.error).toBe('visit_required');

    expect((await api('POST', '/api/v1/venues/venue-1/reviews', { body: { reservation_id: 'x', rating: 5, lang: 'ru' } })).status).toBe(
      401,
    );
  });
});
