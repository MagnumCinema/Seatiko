import { api, chisinauDate, DEMO, localTime, login, newGuest, newOwner, publishedVenue } from './client.js';

// BACKEND_TASKS №33: the venue journal — who did what, before → after, in one feed with the profile journal.

let venue: Awaited<ReturnType<typeof publishedVenue>>;
beforeAll(async () => {
  venue = await publishedVenue();
});

const feed = (query: Record<string, string | number | undefined> = {}, token = venue.ownerToken) => api('GET', '/api/v1/restaurant/activity', { token, query: { venue_id: venue.venueId, ...query } });

describe('venue journal (№33)', () => {
  it('records booking, menu and rules actions with their authors and changes', async () => {
    const guest = await newGuest('journal');
    const booked = await api('POST', '/api/v1/reservations', { token: guest.token, body: { venue_id: venue.venueId, table_id: venue.tables[0].id, guests: 2, reserved_for: localTime(2, '13:00') } });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const id = booked.body.reservation.id;
    await api('POST', `/api/v1/restaurant/reservations/${id}/cancel`, { token: venue.ownerToken, body: { reason: 'Закрыто на банкет' } });
    const t = (s: string) => ({ ru: s, en: s, ro: s });
    const dish = (await api('POST', `/api/v1/restaurant/venues/${venue.venueId}/menu`, { token: venue.ownerToken, body: { category: t('Main'), name: t('Зама'), price: 55 } })).body.item;
    await api('POST', `/api/v1/restaurant/venues/${venue.venueId}/menu/${dish.id}/stop`, { token: venue.ownerToken, body: { stopped: true } });
    await api('PATCH', `/api/v1/restaurant/venues/${venue.venueId}/booking-rules`, { token: venue.ownerToken, body: { hold_minutes: 20, max_late_arrival_min: 40 } });

    const res = await feed();
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const byAction = (a: string) => res.body.activity.find((e: any) => e.action === a);
    expect(byAction('RESERVATION_CREATED')).toMatchObject({ target_type: 'reservation', target_id: id, actor: { role: 'guest', user_id: guest.user.id } });
    expect(byAction('RESERVATION_CREATED').target_label).toMatch(/^\d\d\.\d\d 13:00 · 2 · №\d+$/);
    expect(byAction('RESERVATION_CANCELLED')).toMatchObject({ actor: { role: 'owner' }, note: 'Закрыто на банкет', changes: [{ field: 'status', before: 'CONFIRMED', after: 'CANCELLED' }] });
    expect(byAction('MENU_ITEM_STOPPED')).toMatchObject({ target_label: 'Зама', changes: [{ field: 'stopped', before: false, after: true }] });
    expect(byAction('RULES_UPDATED').changes).toEqual(expect.arrayContaining([{ field: 'hold_minutes', before: 15, after: 20 }]));
    // The application journal (submitted, reviewed, published) is in the same feed.
    expect(res.body.activity.some((e: any) => e.source === 'profile' && e.action === 'APPLICATION_PUBLISHED')).toBe(true);
  });

  it('filters by type, target and text, and pages with a cursor', async () => {
    const onlyBookings = (await feed({ type: 'RESERVATION' })).body.activity;
    expect(onlyBookings.length).toBeGreaterThan(0);
    expect(onlyBookings.every((e: any) => e.action.startsWith('RESERVATION'))).toBe(true);
    expect((await feed({ target_type: 'menu_item' })).body.activity.every((e: any) => e.target_type === 'menu_item')).toBe(true);
    expect((await feed({ q: 'банкет' })).body.activity.some((e: any) => e.action === 'RESERVATION_CANCELLED')).toBe(true);
    expect((await feed({ from: chisinauDate(0), to: chisinauDate(0) })).body.activity.length).toBeGreaterThan(0);

    const first = await feed({ limit: 2 });
    expect(first.body.activity).toHaveLength(2);
    expect(first.body.next_cursor).toEqual(expect.any(String));
    const second = await feed({ limit: 2, cursor: first.body.next_cursor });
    expect(second.body.activity[0].id).not.toBe(first.body.activity[1].id);
    expect(new Date(second.body.activity[0].created_at).getTime()).toBeLessThanOrEqual(new Date(first.body.activity[1].created_at).getTime());
  });

  it('only the owner and admins read it', async () => {
    const stranger = await newOwner();
    expect((await feed({}, stranger.token)).status).toBe(403);
    expect((await feed({}, (await newGuest('journal-guest')).token)).status).toBe(403);
    const admin = await login(DEMO.admin.email, DEMO.admin.password);
    expect((await feed({}, admin)).body.activity.length).toBeGreaterThan(0);
  });
});
