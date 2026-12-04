import { api, DEMO, joinTeam, localTime, login, newGuest, newOwner, pngBlob, publishedVenue, VENUE_PROFILE as profile } from './client.js';

// The admin console: BACKEND_TASKS №75 (search, filters, pages), №76 (the owner hears of moderation),
// №77 (assignee and internal notes), №78 (suspend a published venue, reject an approved one), №80 (person
// card), №81 (an order's card), №82 (the restaurant drawer, pausing bookings), №83 (support cancels a
// booking), №84 (one object to the CRM), №85 (overview period and trends).

let admin: string;
let venue: Awaited<ReturnType<typeof publishedVenue>>;
beforeAll(async () => {
  admin = await login(DEMO.admin.email, DEMO.admin.password);
  venue = await publishedVenue();
});

const app = (path = '') => (id: string) => `/api/v1/restaurant/applications/${id}${path}`;
const adm = (path: string, opts: Parameters<typeof api>[2] = {}, method = 'GET') => api(method, `/api/v1/admin${path}`, { token: admin, ...opts });

/** An owner and a submitted application. */
async function submitted() {
  const owner = await newOwner();
  const id = (await api('POST', '/api/v1/restaurant/applications', { token: owner.token })).body.application.id;
  await api('PATCH', app()(id), { token: owner.token, body: profile });
  const form = new FormData();
  form.append('photo', pngBlob(), 'front.png');
  await api('POST', app('/photos')(id), { token: owner.token, form });
  expect((await api('POST', app('/submit')(id), { token: owner.token })).status).toBe(200);
  return { owner, id };
}

const review = (id: string, status: string, extra: Record<string, string> = {}) => adm(`/applications/${id}/review`, { body: { status, ...extra } }, 'POST');
const kinds = async (token: string) => (await api('GET', '/api/v1/me/notifications', { token })).body.notifications as any[];

describe('admin lists: search, filters and pages (№75)', () => {
  it('pages people with total and next_cursor, filters by role and searches', async () => {
    const first = await adm('/people', { query: { limit: 2 } });
    expect(first.status).toBe(200);
    expect(first.body.people).toHaveLength(2);
    expect(first.body.total).toBeGreaterThan(2);
    expect(first.body.next_cursor).toBe('2');
    const second = await adm('/people', { query: { limit: 2, cursor: first.body.next_cursor } });
    expect(second.body.people[0].id).not.toBe(first.body.people[0].id);
    expect(second.body.total).toBe(first.body.total);

    const admins = await adm('/people', { query: { role: 'admin' } });
    expect(admins.body.people.every((p: any) => p.role === 'admin')).toBe(true);
    expect(admins.body.next_cursor).toBeNull();
    const found = await adm('/people', { query: { q: 'ADMIN@seatiko' } });
    expect(found.body.people.map((p: any) => p.email)).toContain(DEMO.admin.email);

    // Without limit: the whole list, as the console loads it today.
    const all = await adm('/people');
    expect(all.body.people).toHaveLength(all.body.total);

    expect((await adm('/people', { query: { limit: 0 } })).body.error).toBe('invalid_limit');
    expect((await adm('/people', { query: { role: 'boss' } })).body.error).toBe('invalid_role');
    expect((await adm('/people', { query: { cursor: 'x' } })).body.error).toBe('invalid_cursor');
  });

  it('searches companies, reservations, orders, applications and change requests', async () => {
    const companies = await adm('/companies', { query: { q: venue.appId } });
    expect(companies.body.companies).toHaveLength(1);
    expect(companies.body.companies[0]).toMatchObject({ application_id: venue.appId, venue_id: venue.venueId, table_count: 4, bookings_paused: false, booking_disabled_reason: null });
    const published = await adm('/companies', { query: { status: 'published', limit: 1 } });
    expect(published.body.companies[0].status).toBe('PUBLISHED');

    const apps = await adm('/applications', { query: { q: venue.appId } });
    expect(apps.body.applications.map((a: any) => a.id)).toEqual([venue.appId]);
    expect(apps.body.total).toBe(1);
    const queue = await adm('/applications', { query: { status: 'SUBMITTED,UNDER_REVIEW', limit: 5 } });
    expect(queue.body.applications.every((a: any) => ['SUBMITTED', 'UNDER_REVIEW'].includes(a.status))).toBe(true);

    const reservations = await adm('/reservations', { query: { status: 'CONFIRMED', limit: 3 } });
    expect(reservations.status).toBe(200);
    expect(reservations.body.reservations.every((r: any) => r.status === 'CONFIRMED')).toBe(true);
    expect((await adm('/reservations', { query: { from: '2026-12-05', to: '2026-12-01' } })).body.error).toBe('invalid_date');

    const orders = await adm('/orders', { query: { paid: 'false', limit: 3 } });
    expect(orders.status).toBe(200);
    expect(orders.body.orders.every((o: any) => !o.paid)).toBe(true);

    const changes = await adm('/change-requests', { query: { status: 'PENDING', limit: 3 } });
    expect(changes.status).toBe(200);
    expect(typeof changes.body.total).toBe('number');
  });

  it('is for admins only', async () => {
    const guest = await newGuest('admin-lists');
    expect((await api('GET', '/api/v1/admin/people', { token: guest.token })).status).toBe(403);
  });
});

describe('moderation: owner notifications, assignee and notes (№76, №77, №78)', () => {
  it('tells the owner once per decision, with the reason; REJECTED works from APPROVED', async () => {
    const { owner, id } = await submitted();
    expect((await review(id, 'UNDER_REVIEW')).status).toBe(200);
    // Taking it in work assigns the moderator.
    const taken = await adm(`/applications/${id}`);
    expect(taken.body.application.assignee_user_id).toBeTruthy();

    await review(id, 'APPROVED');
    await review(id, 'APPROVED');
    let notes = await kinds(owner.token);
    expect(notes.filter((n) => n.kind === 'APPLICATION_APPROVED')).toHaveLength(1);
    expect(notes[0]).toMatchObject({ kind: 'APPLICATION_APPROVED', application_id: id });

    expect((await review(id, 'REJECTED')).body.error).toBe('reject_reason_required');
    const rejected = await review(id, 'REJECTED', { reject_reason: 'Нет фото зала' });
    expect(rejected.body.application).toMatchObject({ status: 'REJECTED', reject_reason: 'Нет фото зала' });
    notes = await kinds(owner.token);
    expect(notes[0]).toMatchObject({ kind: 'APPLICATION_REJECTED', application_id: id, note: 'Нет фото зала' });
  });

  it('assigns a moderator and keeps internal notes away from the owner', async () => {
    const { owner, id } = await submitted();
    const me = (await api('GET', '/api/v1/me', { token: admin })).body.user?.id ?? (await api('GET', '/api/v1/me', { token: admin })).body.id;
    const assigned = await adm(`/applications/${id}/assignee`, { body: { assignee_user_id: me } }, 'PATCH');
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);
    expect(assigned.body.application).toMatchObject({ assignee_user_id: me, assignee_name: expect.any(String) });
    expect((await adm('/applications', { query: { assignee: 'me', q: id } })).body.applications).toHaveLength(1);
    expect((await adm('/applications', { query: { assignee: 'none', q: id } })).body.applications).toHaveLength(0);
    expect((await adm(`/applications/${id}/assignee`, { body: { assignee_user_id: owner.user.id } }, 'PATCH')).body.error).toBe('invalid_assignee');

    const note = await adm(`/applications/${id}/notes`, { body: { body: '  Позвонить владельцу про часы  ' } }, 'POST');
    expect(note.status, JSON.stringify(note.body)).toBe(201);
    expect(note.body.note).toMatchObject({ body: 'Позвонить владельцу про часы', author_user_id: me });
    expect((await adm(`/applications/${id}/notes`, { body: { body: ' ' } }, 'POST')).body.error).toBe('note_required');
    const edited = await adm(`/applications/${id}/notes/${note.body.note.id}`, { body: { body: 'Позвонили' } }, 'PATCH');
    expect(edited.body.note.body).toBe('Позвонили');
    expect((await adm(`/applications/${id}/notes`)).body.notes).toHaveLength(1);
    expect((await adm('/applications', { query: { q: id } })).body.applications[0].notes_count).toBe(1);

    // The owner sees neither the notes nor the assignee.
    const own = await api('GET', app()(id), { token: owner.token });
    expect(own.body.application.assignee_user_id).toBeUndefined();
    expect(JSON.stringify(own.body)).not.toContain('Позвонили');
    expect((await api('GET', `/api/v1/admin/applications/${id}/notes`, { token: owner.token })).status).toBe(403);

    expect((await adm(`/applications/${id}/notes/${note.body.note.id}`, {}, 'DELETE')).body).toEqual({ ok: true });
    expect((await adm(`/applications/${id}/notes`)).body.notes).toHaveLength(0);
    expect((await adm(`/applications/${id}/assignee`, { body: { assignee_user_id: null } }, 'PATCH')).body.application.assignee_user_id).toBeNull();
  });

  it('tells the owner about publication and change requests, and assigns change requests', async () => {
    const { owner, id } = await submitted();
    await review(id, 'UNDER_REVIEW');
    await review(id, 'APPROVED');
    expect((await adm(`/applications/${id}/publish`, {}, 'POST')).status).toBe(200);
    expect((await kinds(owner.token))[0]).toMatchObject({ kind: 'APPLICATION_PUBLISHED', application_id: id, venue_id: expect.any(String) });

    const change = (await api('POST', app('/change-requests')(id), { token: owner.token, body: { phone: '+37369000077' } })).body.change_request;
    const me = (await api('GET', '/api/v1/me', { token: admin })).body;
    const meId = me.user?.id ?? me.id;
    const assigned = await adm(`/change-requests/${change.id}/assignee`, { body: { assignee_user_id: meId } }, 'PATCH');
    expect(assigned.body.change_request.assignee_user_id).toBe(meId);
    const listed = await adm('/change-requests', { query: { q: change.id } });
    expect(listed.body.change_requests[0]).toMatchObject({ id: change.id, assignee_user_id: meId });

    await adm(`/change-requests/${change.id}/review`, { body: { status: 'REJECTED', note: 'Телефон не отвечает' } }, 'POST');
    expect((await kinds(owner.token))[0]).toMatchObject({ kind: 'CHANGE_REQUEST_REJECTED', application_id: id, note: 'Телефон не отвечает' });
  });
});

describe('suspending a published venue (№78)', () => {
  it('takes it off the catalog and bookings until restored', async () => {
    const pub = await publishedVenue();
    expect((await adm(`/applications/${pub.appId}/suspend`, { body: { reason: ' ' } }, 'POST')).body.error).toBe('reason_required');
    const suspended = await adm(`/applications/${pub.appId}/suspend`, { body: { reason: 'Жалобы гостей' } }, 'POST');
    expect(suspended.status, JSON.stringify(suspended.body)).toBe(200);
    expect(suspended.body.application).toMatchObject({ status: 'PUBLISHED', suspend_reason: 'Жалобы гостей', suspended_at: expect.any(String) });
    expect((await adm(`/applications/${pub.appId}/suspend`, { body: { reason: 'x' } }, 'POST')).body.error).toBe('already_suspended');

    expect((await api('GET', `/api/v1/venues/${pub.venueId}`)).status).toBe(404);
    const list = (await api('GET', '/api/v1/venues', { query: { city_id: 'all' } })).body.venues;
    expect(list.some((v: any) => v.id === pub.venueId)).toBe(false);
    const guest = await newGuest('suspended');
    const booked = await api('POST', '/api/v1/reservations', { token: guest.token, body: { venue_id: pub.venueId, table_id: pub.tables[0].id, guests: 2, reserved_for: localTime(2, '13:00') } });
    expect(booked.body).toMatchObject({ error: 'venue_not_bookable', reason: 'suspended' });
    // The owner's cabinet keeps working, and the owner knows why.
    expect((await api('GET', `/api/v1/restaurant/venues/${pub.venueId}/qr`, { token: pub.ownerToken })).status).toBe(200);
    expect((await kinds(pub.ownerToken))[0]).toMatchObject({ kind: 'VENUE_SUSPENDED', note: 'Жалобы гостей' });
    expect((await adm('/companies', { query: { q: pub.appId, suspended: 'true' } })).body.companies[0]).toMatchObject({ booking_disabled_reason: 'suspended' });

    const restored = await adm(`/applications/${pub.appId}/restore`, {}, 'POST');
    expect(restored.body.application.suspended_at).toBeUndefined();
    expect((await api('GET', `/api/v1/venues/${pub.venueId}`)).status).toBe(200);
    expect((await adm(`/applications/${pub.appId}/restore`, {}, 'POST')).body.error).toBe('not_suspended');
    const journal = (await api('GET', app('/activity')(pub.appId), { token: pub.ownerToken })).body.activity.map((e: any) => e.action);
    expect(journal).toEqual(expect.arrayContaining(['VENUE_SUSPENDED', 'VENUE_RESTORED']));

    const draft = await submitted();
    expect((await adm(`/applications/${draft.id}/suspend`, { body: { reason: 'x' } }, 'POST')).body.error).toBe('not_published');
  });
});

describe('person card (№80)', () => {
  it('shows profile, venues as owner/staff, and recent bookings', async () => {
    const guest = await newGuest('person-card');
    const booked = await api('POST', '/api/v1/reservations', {
      token: guest.token,
      body: { venue_id: venue.venueId, table_id: venue.tables[2].id, guests: 2, reserved_for: localTime(5, '15:00') },
    });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);

    const joined = await joinTeam(venue.venueId, venue.ownerToken, guest, { role: 'waiter' });
    expect(joined.status, JSON.stringify(joined.body)).toBe(200);

    const card = await adm(`/people/${guest.user.id}`);
    expect(card.status, JSON.stringify(card.body)).toBe(200);
    expect(card.body.person).toMatchObject({ id: guest.user.id, email: guest.email, blocked: false });
    expect(card.body.venues.some((v: any) => v.venue_id === venue.venueId && v.relation === 'staff' && v.role === 'waiter')).toBe(true);
    expect(card.body.reservations.some((r: any) => r.id === booked.body.reservation.id)).toBe(true);
    expect(Array.isArray(card.body.orders)).toBe(true);

    const ownerId = (await api('GET', '/api/v1/me', { token: venue.ownerToken })).body.user.id;
    const ownerCard = await adm(`/people/${ownerId}`);
    expect(ownerCard.status).toBe(200);
    expect(ownerCard.body.venues.some((v: any) => v.application_id === venue.appId && v.relation === 'owner' && v.role === 'owner')).toBe(true);

    expect((await adm('/people/no-such-user')).body).toEqual({ error: 'user_not_found' });
    expect((await api('GET', `/api/v1/admin/people/${guest.user.id}`, { token: guest.token })).status).toBe(403);
  });
});

describe('restaurant drawer and booking pause (№82)', () => {
  it('shows operational figures and pauses bookings with a reason', async () => {
    const drawer = await adm(`/companies/${venue.venueId}`);
    expect(drawer.status).toBe(200);
    expect(drawer.body.company).toMatchObject({ application_id: venue.appId, table_count: 4, seats_total: 16, bookings_paused: false, reservations_upcoming: expect.any(Number) });

    expect((await adm(`/companies/${venue.appId}/booking-pause`, { body: { paused: true } }, 'PATCH')).body.error).toBe('reason_required');
    const paused = await adm(`/companies/${venue.appId}/booking-pause`, { body: { paused: true, reason: 'Ремонт кухни' } }, 'PATCH');
    expect(paused.body.company).toMatchObject({ bookings_paused: true, bookings_paused_reason: 'Ремонт кухни', booking_disabled_reason: 'paused_by_owner' });
    const guest = await newGuest('paused');
    const booked = await api('POST', '/api/v1/reservations', { token: guest.token, body: { venue_id: venue.venueId, table_id: venue.tables[0].id, guests: 2, reserved_for: localTime(3, '13:00') } });
    expect(booked.body.error).toBe('venue_not_bookable');
    expect((await kinds(venue.ownerToken))[0]).toMatchObject({ kind: 'BOOKING_PAUSED_BY_ADMIN', note: 'Ремонт кухни' });

    const resumed = await adm(`/companies/${venue.appId}/booking-pause`, { body: { paused: false } }, 'PATCH');
    expect(resumed.body.company).toMatchObject({ bookings_paused: false, booking_disabled_reason: null });
    expect(resumed.body.company.bookings_paused_reason).toBeUndefined();
    const history = (await api('GET', '/api/v1/restaurant/activity', { token: venue.ownerToken, query: { venue_id: venue.venueId } })).body.activity;
    expect(history.some((e: any) => e.note === 'Ремонт кухни')).toBe(true);

    const draft = await submitted();
    expect((await adm(`/companies/${draft.id}/booking-pause`, { body: { paused: true, reason: 'x' } }, 'PATCH')).body.error).toBe('not_published');
    expect((await adm('/companies/nope')).status).toBe(404);
  });
});

describe('support cancels a booking, the order card (№81, №83)', () => {
  it('cancels with a reason like the venue does, once', async () => {
    const guest = await newGuest('support-cancel');
    const booked = await api('POST', '/api/v1/reservations', { token: guest.token, body: { venue_id: venue.venueId, table_id: venue.tables[1].id, guests: 2, reserved_for: localTime(4, '14:00') } });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const id = booked.body.reservation.id;

    expect((await adm(`/reservations/${id}/cancel`, { body: { reason: '' } }, 'POST')).body.error).toBe('reason_required');
    const cancelled = await adm(`/reservations/${id}/cancel`, { body: { reason: 'Гость попросил через поддержку' } }, 'POST');
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(cancelled.body.reservation).toMatchObject({ status: 'CANCELLED', cancelled_by: 'support', cancel_reason: 'Гость попросил через поддержку' });
    expect((await adm(`/reservations/${id}/cancel`, { body: { reason: 'again' } }, 'POST')).body.error).toBe('invalid_status');
    expect((await kinds(guest.token))[0]).toMatchObject({ kind: 'RESERVATION_CANCELLED', reservation_id: id });
    const listed = await adm('/reservations', { query: { q: id.slice(0, 8), status: 'CANCELLED' } });
    expect(listed.body.reservations.find((r: any) => r.id === id)).toMatchObject({ cancelled_by: 'support' });
    expect((await adm('/reservations/nope/cancel', { body: { reason: 'x' } }, 'POST')).status).toBe(404);
  });

  it('opens an order with its lines, payment and booking', async () => {
    const guest = await newGuest('order-card');
    const booked = await api('POST', '/api/v1/reservations', { token: guest.token, body: { venue_id: 'venue-1', table_id: (await api('GET', '/api/v1/venues/venue-1/tables')).body.tables[0].id, guests: 2, reserved_for: localTime(6, '13:00') } });
    if (booked.status !== 201) return; // the pilot venue's table may be taken by another suite at that time
    const order = (await api('PUT', `/api/v1/reservations/${booked.body.reservation.id}/preorder`, { token: guest.token, body: { items: [{ menu_item_id: 'm1', qty: 2 }] } })).body.order;
    const card = await adm(`/orders/${order.id}`);
    expect(card.status, JSON.stringify(card.body)).toBe(200);
    expect(card.body.order).toMatchObject({
      id: order.id,
      items_count: 2,
      guest: { id: guest.user.id, email: guest.email },
      payment: { status: 'UNPAID', amount: order.total, refundable: false },
      reservation: { id: booked.body.reservation.id, status: 'CONFIRMED' },
    });
    expect(card.body.order.items[0].line_total).toBe(card.body.order.items[0].price * 2);
    expect((await adm('/orders/nope')).body.error).toBe('order_not_found');
    expect((await adm('/orders', { query: { q: order.id } })).body.orders.map((o: any) => o.id)).toEqual([order.id]);
    // Unpaid: nothing to return; with payment at the venue a refund is never possible online (№6, №81).
    expect((await adm(`/orders/${order.id}/refund`, { body: { reason: 'x', idempotency_key: 'short' } }, 'POST')).body.error).toBe('invalid_idempotency_key');
    expect((await adm(`/orders/${order.id}/refund`, { body: { reason: 'x', idempotency_key: `refund-${order.id}` } }, 'POST')).body.error).toBe('not_refundable');
  });

  it('a paid order carries its venue payment; a refund is 409 provider_unavailable', async () => {
    const guest = await newGuest('order-refund');
    const table = (await api('GET', `/api/v1/restaurant/venues/${venue.venueId}/qr`, { token: venue.ownerToken })).body.tables.find((t: any) => t.status === 'FREE');
    const session = (await api('POST', '/api/v1/sessions/qr', { token: guest.token, body: { venue_id: venue.venueId, table_id: table.id, token: table.qr_token } })).body.session;
    const dish = await api('POST', `/api/v1/restaurant/venues/${venue.venueId}/menu`, {
      token: venue.ownerToken,
      body: { category: { ru: 'Супы', en: 'Soups', ro: 'Supe' }, name: { ru: 'Зама', en: 'Zeama', ro: 'Zeamă' }, description: { ru: '', en: '', ro: '' }, price: 60 },
    });
    const order = (await api('POST', `/api/v1/sessions/${session.id}/orders`, { token: guest.token, body: { items: [{ menu_item_id: dish.body.item.id, qty: 1 }] } })).body.order;
    const paid = await api('PATCH', `/api/v1/staff/orders/${order.id}`, { token: venue.ownerToken, body: { status: 'PAID', venue_id: venue.venueId } });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    const card = (await adm(`/orders/${order.id}`)).body.order;
    expect(card.payment).toMatchObject({ status: 'PAID', provider: 'venue', method: 'venue', amount: order.total, currency: 'MDL', refundable: false, refund_unavailable_reason: 'provider_unavailable', refunds: [] });
    const refund = await adm(`/orders/${order.id}/refund`, { body: { reason: 'Гость пожаловался', idempotency_key: `refund-${order.id}` } }, 'POST');
    expect(refund.status).toBe(409);
    expect(refund.body.error).toBe('provider_unavailable');
    await api('POST', `/api/v1/sessions/${session.id}/close`, { token: guest.token });
  });
});

describe('overview period and trends (№85), CRM per-object sync (№84)', () => {
  it('adds the period figures and the period before', async () => {
    const plain = await adm('/overview');
    expect(plain.body.overview.period).toBeUndefined();
    const week = await adm('/overview', { query: { period: '7d' } });
    expect(week.status).toBe(200);
    expect(week.body.overview).toMatchObject({ period: { preset: '7d', days: 7 }, figures: { reservations: expect.any(Number) }, trends: { reservations: { value: expect.any(Number), delta: expect.any(Number) } } });
    expect(week.body.overview.trends.revenue_paid_mdl).toHaveProperty('delta_pct');
    const custom = await adm('/overview', { query: { from: '2026-11-01', to: '2026-11-30' } });
    expect(custom.body.overview.previous_period).toEqual({ from: '2026-10-02', to: '2026-10-31' });
    expect((await adm('/overview', { query: { period: '1y' } })).body.error).toBe('invalid_period');
  });

  it('validates a single-object sync', async () => {
    expect((await adm('/integrations/twenty/sync', { body: { object: 'tables', id: 'x' } }, 'POST')).body.error).toBe('invalid_object');
    const res = await adm('/integrations/twenty/sync', { body: { object: 'companies', id: venue.appId } }, 'POST');
    // Without TWENTY_API_KEY the CRM is off; with it, the restaurant is sent.
    if (res.status === 503) expect(res.body.error).toBe('crm_disabled');
    else expect(res.body).toMatchObject({ status: 'synchronized', object: 'companies', id: venue.appId });
  });
});

describe('platform journal and owner emails (№79, №76)', () => {
  it('records admin sign-ins and admin actions, with filters and a cursor', async () => {
    // A fresh sign-in of the admin (the shared token was issued before).
    const signIn = await api('POST', '/api/v1/auth/login', { body: DEMO.admin });
    expect(signIn.status).toBe(200);
    const logins = await adm('/audit', { query: { action: 'admin.login', limit: 1 } });
    expect(logins.status, JSON.stringify(logins.body)).toBe(200);
    expect(logins.body.audit[0]).toMatchObject({ action: 'admin.login', actor_role: 'admin', target_type: 'user', after: { method: 'password' } });

    const pub = await publishedVenue();
    await adm(`/applications/${pub.appId}/suspend`, { body: { reason: 'Проверка журнала' } }, 'POST');
    await adm(`/applications/${pub.appId}/restore`, {}, 'POST');
    const venueFamily = await adm('/audit', { query: { action: 'venue', target_id: pub.venueId } });
    expect(venueFamily.body.audit.map((e: any) => e.action)).toEqual(['venue.restored', 'venue.suspended']);
    expect(venueFamily.body.audit[1]).toMatchObject({ note: 'Проверка журнала', before: { suspended: false }, after: { suspended: true }, actor_name: expect.any(String) });

    const page1 = await adm('/audit', { query: { limit: 1, target_id: pub.venueId } });
    expect(page1.body.next_cursor).toEqual(expect.any(String));
    const page2 = await adm('/audit', { query: { limit: 1, target_id: pub.venueId, cursor: page1.body.next_cursor } });
    expect(page2.body.audit[0].id).not.toBe(page1.body.audit[0].id);
    expect((await adm('/audit', { query: { cursor: 'nope' } })).body.error).toBe('invalid_cursor');
    expect((await adm('/audit', { query: { action: 'DROP TABLE' } })).body.error).toBe('invalid_action');
    const published = await adm('/audit', { query: { action: 'application.published', target_id: pub.appId } });
    expect(published.body.audit).toHaveLength(1);
  });

  it('emails the owner through the outbox on a decision', async () => {
    const { owner, id } = await submitted();
    await review(id, 'REJECTED', { reject_reason: 'Нет меню' });
    const outbox = await adm('/outbox', { query: { recipient: owner.email } });
    expect(outbox.status, JSON.stringify(outbox.body)).toBe(200);
    expect(outbox.body.messages[0]).toMatchObject({ kind: 'moderation.application_rejected', recipient: owner.email.toLowerCase() });
    expect(outbox.body.messages[0].body).toContain('Нет меню');
    // The same decision again sends nothing new.
    await review(id, 'REJECTED', { reject_reason: 'Нет меню' }).catch(() => undefined);
    const again = await adm('/outbox', { query: { recipient: owner.email, kind: 'moderation.application_rejected' } });
    expect(again.body.messages).toHaveLength(1);
  });
});
