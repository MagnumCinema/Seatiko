import { api, chisinauDate, localTime, newGuest, publishedVenue } from './client.js';

// BACKEND_TASKS №35: the venue's day for the cabinet overview in one call.

let venue: Awaited<ReturnType<typeof publishedVenue>>;
beforeAll(async () => {
  venue = await publishedVenue();
});

const today = (token = venue.ownerToken) => api('GET', `/api/v1/restaurant/venues/${venue.venueId}/today`, { token });

describe('venue day summary (№35)', () => {
  it('sums tomorrow, tables, menu, team and schedule in one answer', async () => {
    const guests = [await newGuest('today-a'), await newGuest('today-b')];
    for (const [i, g] of guests.entries()) {
      const res = await api('POST', '/api/v1/reservations', { token: g.token, body: { venue_id: venue.venueId, table_id: venue.tables[i].id, guests: 2 + i, reserved_for: localTime(1, i ? '19:00' : '13:00') } });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
    const t = (s: string) => ({ ru: s, en: s, ro: s });
    const dish = (await api('POST', `/api/v1/restaurant/venues/${venue.venueId}/menu`, { token: venue.ownerToken, body: { category: t('Main'), name: t('Зама'), price: 50 } })).body.item;
    await api('POST', `/api/v1/restaurant/venues/${venue.venueId}/menu/${dish.id}/stop`, { token: venue.ownerToken, body: { stopped: true } });

    const res = await today();
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      venue_id: venue.venueId,
      day: chisinauDate(0),
      timezone: 'Europe/Chisinau',
      tomorrow: { bookings: 2, covers: 5, cancelled: 0, no_show: 0 },
      tables: { total: 4, seats: 16 },
      menu: { dishes: 1, stopped: 1 },
      staff: { active: 0, invited: 0 },
      waiter_calls_pending: 0,
      orders_active: 0,
    });
    expect(res.body.today).toMatchObject({ seated_now: { bookings: 0, guests: 0 }, late: [], not_marked: [] });
    expect(res.body.shifts).toMatchObject({ today: [], problems_count: 0 });
    expect(Array.isArray(res.body.shifts.roles_without_shift)).toBe(true);
  });

  it('is for people who handle the venue only', async () => {
    expect((await today((await newGuest('today-guest')).token)).status).toBe(403);
    const other = await publishedVenue();
    expect((await today(other.ownerToken)).status).toBe(403);
  });
});

describe('venue period report (№45)', () => {
  const reports = (query: Record<string, string> = {}, token = venue.ownerToken) => api('GET', `/api/v1/restaurant/venues/${venue.venueId}/reports`, { token, query });

  it('reports bookings, guests, sources and the period before', async () => {
    const res = await reports({ from: chisinauDate(0), to: chisinauDate(2) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.period).toEqual({ from: chisinauDate(0), to: chisinauDate(2), days: 3 });
    expect(res.body.previous_period).toEqual({ from: chisinauDate(-3), to: chisinauDate(-1) });
    // The two bookings for tomorrow (first suite above): upcoming guests count as covers.
    expect(res.body.summary).toMatchObject({ bookings: 2, covers: 5, upcoming: 2, cancelled: 0, no_show: 0 });
    expect(res.body.by_day.map((d: any) => d.day)).toEqual([chisinauDate(0), chisinauDate(1), chisinauDate(2)]);
    expect(res.body.by_day[1]).toMatchObject({ bookings: 2, covers: 5 });
    expect(res.body.by_source).toEqual([{ source: 'WEB', count: 2, share: 1 }]);
    expect(res.body.by_weekday).toHaveLength(7);
    expect(res.body.returning_guests).toEqual({ guests: 2, returning: 0 });
    expect(res.body.revenue).toMatchObject({ total: 0, orders: 0, previous_total: 0 });
    expect(res.body.team).toMatchObject({ hours: 0, shifts: 0, by_role: [], by_person: [] });
  });

  it('defaults to the last 30 days and checks the period', async () => {
    const res = await reports();
    expect(res.body.period).toMatchObject({ to: chisinauDate(0), days: 30 });
    expect((await reports({ from: chisinauDate(2), to: chisinauDate(0) })).body.error).toBe('invalid_date');
    expect((await reports({ from: '2025-01-01', to: '2026-12-31' })).body.error).toBe('period_too_long');
    expect((await reports({}, (await newGuest('reports-guest')).token)).status).toBe(403);
  });
});
