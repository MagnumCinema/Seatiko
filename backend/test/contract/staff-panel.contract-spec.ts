import { api, BASE_URL, chisinauDate, DEMO, freeSlot, joinTeam, login, newGuest, publishedVenue } from './client.js';

// The staff panel (BACKEND_TASKS №52, №53, №55, №56 and the PR #49 review): orders and calls with
// tables and stage times, bookings of one day with guest names, the live stream, push, the waitlist
// undo and SMS, taking back a declined shift.

let venue: Awaited<ReturnType<typeof publishedVenue>>;
let waiter: Awaited<ReturnType<typeof newGuest>>;
let cook: Awaited<ReturnType<typeof newGuest>>;
let waiterMember: any;
let admin: string;

const team = (path = '') => `/api/v1/restaurant/venues/${venue.venueId}${path}`;

beforeAll(async () => {
  venue = await publishedVenue();
  admin = await login(DEMO.admin.email, DEMO.admin.password);
  waiter = await newGuest('panel-waiter');
  cook = await newGuest('panel-cook');
  waiterMember = (await joinTeam(venue.venueId, venue.ownerToken, waiter, { name: 'Анна', role: 'waiter' })).body.staff;
  await joinTeam(venue.venueId, venue.ownerToken, cook, { role: 'cook' });
});

/** A guest sits at a free table by QR; returns the session and the table. */
async function seatedGuest(prefix: string) {
  const guest = await newGuest(prefix);
  const qr = await api('GET', team('/qr'), { token: venue.ownerToken });
  const table = qr.body.tables.find((t: any) => t.status === 'FREE');
  const scan = await api('POST', '/api/v1/sessions/qr', { token: guest.token, body: { venue_id: venue.venueId, table_id: table.id, token: table.qr_token } });
  expect(scan.status, JSON.stringify(scan.body)).toBe(201);
  return { guest, session: scan.body.session, table };
}

async function dish() {
  const res = await api('POST', team('/menu'), {
    token: venue.ownerToken,
    body: { category: { ru: 'Супы', en: 'Soups', ro: 'Supe' }, name: { ru: 'Зама', en: 'Zeama', ro: 'Zeamă' }, description: { ru: '', en: '', ro: '' }, price: 40 },
  });
  return res.body.item.id as string;
}

/** Reads a staff stream until `until` matches an event or the time runs out. */
async function readStream(token: string, onReady: () => Promise<unknown>, until: (event: string, data: any) => boolean, ms = 8_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  const seen: Array<{ event: string; data: any }> = [];
  try {
    const res = await fetch(`${BASE_URL}/api/v1/staff/stream?venue_id=${venue.venueId}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' }, signal: controller.signal });
    expect(res.status).toBe(200);
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let end = buffer.indexOf('\n\n');
      while (end !== -1) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const event = /^event: (.+)$/m.exec(block)?.[1];
        const data = /^data: (.+)$/m.exec(block)?.[1];
        if (event && data) {
          const parsed = JSON.parse(data);
          seen.push({ event, data: parsed });
          if (event === 'ready') await onReady();
          if (until(event, parsed)) return seen;
        }
        end = buffer.indexOf('\n\n');
      }
    }
  } catch (error) {
    if ((error as Error).name !== 'AbortError') throw error;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  return seen;
}

/** Messages of the admin outbox matching a filter, waiting a little for ones sent after the response. */
async function outbox(query: Record<string, string>, match: (m: any) => boolean, tries = 20): Promise<any> {
  for (let i = 0; i < tries; i++) {
    const res = await api('GET', '/api/v1/admin/outbox', { token: admin, query: { ...query, limit: '50' } });
    const found = res.body.messages?.find(match);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 250));
  }
  return undefined;
}

describe('orders and calls (№52)', () => {
  it('a call has its table, who took it and when', async () => {
    const { guest, session, table } = await seatedGuest('panel-call');
    const call = (await api('POST', `/api/v1/sessions/${session.id}/waiter-calls`, { token: guest.token, body: { reason: 'bill' } })).body.waiter_call;

    const open = await api('GET', '/api/v1/staff/waiter-calls', { token: waiter.token, query: { venue_id: venue.venueId, status: 'open' } });
    expect(open.status).toBe(200);
    expect(open.body.waiter_calls.find((c: any) => c.id === call.id)).toMatchObject({ table_number: table.number, status: 'PENDING' });

    const accepted = await api('POST', `/api/v1/staff/waiter-calls/${call.id}/accept`, { token: waiter.token });
    expect(accepted.body.waiter_call).toMatchObject({ status: 'ACCEPTED', accepted_by: waiterMember.user_id, accepted_by_name: 'Анна', accepted_at: expect.any(String) });
    expect((await api('POST', `/api/v1/staff/waiter-calls/${call.id}/accept`, { token: venue.ownerToken })).body.error).toBe('already_accepted');
    const done = await api('POST', `/api/v1/staff/waiter-calls/${call.id}/complete`, { token: waiter.token });
    expect(done.body.waiter_call).toMatchObject({ status: 'DONE', done_at: expect.any(String) });

    const stillOpen = await api('GET', '/api/v1/staff/waiter-calls', { token: waiter.token, query: { venue_id: venue.venueId, status: 'open' } });
    expect(stillOpen.body.waiter_calls.some((c: any) => c.id === call.id)).toBe(false);
    const today = await api('GET', '/api/v1/staff/waiter-calls', { token: waiter.token, query: { venue_id: venue.venueId, status: 'done', day: chisinauDate(0) } });
    expect(today.body.waiter_calls.some((c: any) => c.id === call.id)).toBe(true);
    const yesterday = await api('GET', '/api/v1/staff/waiter-calls', { token: waiter.token, query: { venue_id: venue.venueId, status: 'done', day: chisinauDate(-1) } });
    expect(yesterday.body.waiter_calls.some((c: any) => c.id === call.id)).toBe(false);
    expect((await api('GET', '/api/v1/staff/waiter-calls', { token: waiter.token, query: { venue_id: venue.venueId, status: 'later' } })).body.error).toBe('invalid_status');
    await api('POST', `/api/v1/sessions/${session.id}/close`, { token: guest.token });
  });

  it('an order knows its table, moves forward only and stamps each stage', async () => {
    const { guest, session, table } = await seatedGuest('panel-order');
    const itemId = await dish();
    const order = (await api('POST', `/api/v1/sessions/${session.id}/orders`, { token: guest.token, body: { items: [{ menu_item_id: itemId, qty: 1 }] } })).body.order;
    const since = new Date().toISOString();

    const list = await api('GET', '/api/v1/staff/orders', { token: waiter.token, query: { venue_id: venue.venueId, status: 'open' } });
    expect(list.body.orders.find((o: any) => o.id === order.id)).toMatchObject({ table_id: table.id, table_number: table.number, status: 'SUBMITTED' });

    const patch = (status: string, extra: Record<string, unknown> = {}) => api('PATCH', `/api/v1/staff/orders/${order.id}`, { token: waiter.token, body: { status, ...extra } });
    const preparing = await patch('PREPARING');
    expect(preparing.body.order).toMatchObject({ status: 'PREPARING', preparing_at: expect.any(String), table_number: table.number });
    expect((await patch('PREPARING')).status).toBe(200);
    const ready = await patch('READY');
    expect(ready.body.order.ready_at).toEqual(expect.any(String));
    const back = await patch('SUBMITTED');
    expect(back.status).toBe(409);
    expect(back.body).toMatchObject({ error: 'invalid_transition', from: 'READY', to: 'SUBMITTED' });
    const served = await patch('SERVED');
    expect(served.body.order.served_at).toEqual(expect.any(String));
    expect((await patch('CANCELLED', { reason: 'Нет продуктов' })).body.error).toBe('invalid_transition');

    const changed = await api('GET', '/api/v1/staff/orders', { token: waiter.token, query: { venue_id: venue.venueId, updated_since: since } });
    expect(changed.body.orders.map((o: any) => o.id)).toContain(order.id);
    const closedToday = await api('GET', '/api/v1/staff/orders', { token: waiter.token, query: { venue_id: venue.venueId, day: chisinauDate(0) } });
    expect(closedToday.body.orders.map((o: any) => o.id)).toContain(order.id);
    await api('POST', `/api/v1/sessions/${session.id}/close`, { token: guest.token });
  });

  it('cancels before serving with a reason the guest is told', async () => {
    const { guest, session } = await seatedGuest('panel-cancel');
    const itemId = await dish();
    const order = (await api('POST', `/api/v1/sessions/${session.id}/orders`, { token: guest.token, body: { items: [{ menu_item_id: itemId, qty: 1 }] } })).body.order;
    const noReason = await api('PATCH', `/api/v1/staff/orders/${order.id}`, { token: waiter.token, body: { status: 'CANCELLED' } });
    expect(noReason.body.error).toBe('reason_required');
    const cancelled = await api('PATCH', `/api/v1/staff/orders/${order.id}`, { token: waiter.token, body: { status: 'CANCELLED', reason: 'Закончилась зама' } });
    expect(cancelled.body.order).toMatchObject({ status: 'CANCELLED', cancel_reason: 'Закончилась зама', cancelled_at: expect.any(String) });
    const told = await api('GET', '/api/v1/me/notifications', { token: guest.token });
    expect(told.body.notifications.find((n: any) => n.kind === 'ORDER_CANCELLED')).toMatchObject({ order_id: order.id });
    const closed = await api('GET', '/api/v1/staff/orders', { token: waiter.token, query: { venue_id: venue.venueId, status: 'closed', day: chisinauDate(0) } });
    expect(closed.body.orders.map((o: any) => o.id)).toContain(order.id);
    await api('POST', `/api/v1/sessions/${session.id}/close`, { token: guest.token });
  });
});

describe('bookings for staff (№53)', () => {
  it('one venue day, the guest name, arrival and no-show by the role', async () => {
    const guest = await newGuest('panel-book');
    const slot = await freeSlot(venue.venueId, 1);
    const booked = await api('POST', '/api/v1/reservations', { token: guest.token, body: { venue_id: venue.venueId, table_id: slot.table_id, guests: 2, reserved_for: slot.starts_at } });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const id = booked.body.reservation.id;

    const tomorrow = await api('GET', '/api/v1/staff/reservations', { token: waiter.token, query: { venue_id: venue.venueId, day: chisinauDate(1) } });
    expect(tomorrow.status).toBe(200);
    const row = tomorrow.body.reservations.find((r: any) => r.id === id);
    expect(row).toMatchObject({ guest_name: 'Test Guest' });
    // A waiter has no venue.reservations: no phone (№23).
    expect(row).not.toHaveProperty('guest_phone');
    const today = await api('GET', '/api/v1/staff/reservations', { token: waiter.token, query: { venue_id: venue.venueId, day: chisinauDate(0) } });
    expect(today.body.reservations.some((r: any) => r.id === id)).toBe(false);
    expect((await api('GET', '/api/v1/staff/reservations', { token: waiter.token, query: { venue_id: venue.venueId, day: 'tomorrow' } })).body.error).toBe('invalid_date');

    // The waiter's role may mark arrival (floor.tables): refused only because it is too early.
    expect((await api('POST', `/api/v1/staff/reservations/${id}/seat`, { token: waiter.token })).body.error).toBe('too_early');
    expect((await api('POST', `/api/v1/staff/reservations/${id}/no-show`, { token: waiter.token })).body.error).toBe('too_early');
    const byCook = await api('POST', `/api/v1/staff/reservations/${id}/seat`, { token: cook.token });
    expect(byCook.status).toBe(403);
    expect(byCook.body.error).toBe('permission_required');
    await api('POST', `/api/v1/reservations/${id}/cancel`, { token: guest.token });
  });
});

describe('waitlist (№56, PR #49 review)', () => {
  it('texts a guest at the door, shows until when the table waits', async () => {
    const added = await api('POST', '/api/v1/staff/waitlist', { token: waiter.token, body: { venue_id: venue.venueId, guest_name: 'Ion', phone: '069 123 456', guests: 2, locale: 'ro' } });
    expect(added.status).toBe(201);
    const qr = await api('GET', team('/qr'), { token: venue.ownerToken });
    const table = qr.body.tables.find((t: any) => t.status === 'FREE' && t.seats >= 2);
    const called = await api('POST', `/api/v1/staff/waitlist/${added.body.entry.id}/notify`, { token: waiter.token, body: { table_id: table.id } });
    expect(called.body.entry).toMatchObject({ status: 'READY', notified_via: ['sms'], call_expires_at: expect.any(String) });
    const sms = await outbox({ channel: 'sms', recipient: '+37369123456' }, (m) => m.kind === 'waitlist_ready' && m.body.includes(`masa ${table.number}`));
    expect(sms).toMatchObject({ channel: 'sms', status: 'LOGGED' });
    await api('POST', `/api/v1/staff/waitlist/${added.body.entry.id}/close`, { token: waiter.token, body: { status: 'LEFT' } });
  });

  it('brings back an entry closed by mistake, not one the guest left', async () => {
    const first = await api('POST', '/api/v1/staff/waitlist', { token: waiter.token, body: { venue_id: venue.venueId, guest_name: 'Maria', guests: 2 } });
    const id = first.body.entry.id;
    const closed = await api('POST', `/api/v1/staff/waitlist/${id}/close`, { token: waiter.token, body: { status: 'LEFT' } });
    expect(closed.body.entry).toMatchObject({ status: 'LEFT', closed_by: 'staff', undo_until: expect.any(String) });
    const back = await api('POST', `/api/v1/staff/waitlist/${id}/reopen`, { token: waiter.token });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(back.body.entry).toMatchObject({ status: 'WAITING', position: expect.any(Number) });
    expect(back.body.entry).not.toHaveProperty('closed_at');
    expect((await api('POST', `/api/v1/staff/waitlist/${id}/reopen`, { token: waiter.token })).body.error).toBe('invalid_status');

    const guest = await newGuest('panel-queue');
    const joined = await api('POST', '/api/v1/waitlist', { token: guest.token, body: { venue_id: venue.venueId, guests: 2 } });
    await api('DELETE', `/api/v1/waitlist/${joined.body.entry.id}`, { token: guest.token });
    expect((await api('POST', `/api/v1/staff/waitlist/${joined.body.entry.id}/reopen`, { token: waiter.token })).body.error).toBe('invalid_status');
    await api('POST', `/api/v1/staff/waitlist/${id}/close`, { token: waiter.token, body: { status: 'LEFT' } });
  });
});

describe('shifts: taking a decline back (PR #49 review)', () => {
  it('tells the owner, and the person can withdraw their decline', async () => {
    const shift = (await api('POST', team('/shifts'), { token: venue.ownerToken, body: { staff_id: waiterMember.id, date: chisinauDate(5), start_time: '10:00', end_time: '16:00' } })).body.shift;
    const declined = await api('POST', `/api/v1/staff/shifts/${shift.id}/respond`, { token: waiter.token, body: { status: 'DECLINED', reason: 'Экзамен' } });
    expect(declined.body.shift.status).toBe('DECLINED');
    const told = await api('GET', '/api/v1/me/notifications', { token: venue.ownerToken });
    expect(told.body.notifications.find((n: any) => n.kind === 'SHIFT_DECLINED' && n.shift_id === shift.id)).toMatchObject({ staff_name: 'Анна', at: expect.any(String) });

    expect((await api('POST', `/api/v1/staff/shifts/${shift.id}/withdraw`, { token: venue.ownerToken })).status).toBe(403);
    const back = await api('POST', `/api/v1/staff/shifts/${shift.id}/withdraw`, { token: waiter.token });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(back.body.shift).toMatchObject({ status: 'PENDING' });
    expect(back.body.shift).not.toHaveProperty('reason');
    expect((await api('POST', `/api/v1/staff/shifts/${shift.id}/withdraw`, { token: waiter.token })).body.error).toBe('invalid_status');

    await api('POST', `/api/v1/staff/shifts/${shift.id}/respond`, { token: waiter.token, body: { status: 'CONFIRMED' } });
    await api('POST', `/api/v1/staff/shifts/${shift.id}/respond`, { token: waiter.token, body: { status: 'SWAP_REQUESTED' } });
    const swapTold = await api('GET', '/api/v1/me/notifications', { token: venue.ownerToken });
    expect(swapTold.body.notifications.some((n: any) => n.kind === 'SHIFT_SWAP_REQUESTED' && n.shift_id === shift.id)).toBe(true);
    const confirmedAgain = await api('POST', `/api/v1/staff/shifts/${shift.id}/withdraw`, { token: waiter.token });
    expect(confirmedAgain.body.shift.status).toBe('CONFIRMED');
  });
});

describe('live updates and push (№55)', () => {
  it('streams floor changes the role may see', async () => {
    const { guest, session } = await seatedGuest('panel-live');
    let callId = '';
    const seen = await readStream(
      waiter.token,
      async () => {
        callId = (await api('POST', `/api/v1/sessions/${session.id}/waiter-calls`, { token: guest.token, body: { reason: 'question' } })).body.waiter_call.id;
      },
      (event, data) => event === 'call' && data.id === callId,
    );
    const ready = seen.find((e) => e.event === 'ready');
    expect(ready?.data.kinds).toEqual(expect.arrayContaining(['call', 'order', 'table']));
    expect(seen.find((e) => e.event === 'call' && e.data.id === callId)?.data).toMatchObject({ op: 'insert', status: 'PENDING', venue_id: venue.venueId });

    // A cook does not see calls.
    const cookSeen = await readStream(cook.token, async () => undefined, (event) => event === 'ready');
    expect(cookSeen.find((e) => e.event === 'ready')?.data.kinds).not.toContain('call');
    expect((await api('GET', '/api/v1/staff/stream', { token: guest.token, query: { venue_id: venue.venueId } })).status).toBe(403);
    await api('POST', `/api/v1/sessions/${session.id}/close`, { token: guest.token });
  });

  it('keeps browsers subscribed and pushes a new call to the floor', async () => {
    expect((await api('GET', '/api/v1/me/push', { token: venue.ownerToken })).body).toMatchObject({ enabled: false, transport: 'outbox' });
    const keys = { p256dh: `B${'a'.repeat(86)}`, auth: 'abcdefghijklmnopqrstuv' };
    const bad = await api('POST', '/api/v1/me/push/subscriptions', { token: venue.ownerToken, body: { endpoint: 'http://169.254.169.254/latest', keys } });
    expect(bad.body.error).toBe('invalid_endpoint');
    const endpoint = `https://fcm.googleapis.com/fcm/send/${Date.now()}`;
    const sub = await api('POST', '/api/v1/me/push/subscriptions', { token: venue.ownerToken, body: { endpoint, keys } });
    expect(sub.status, JSON.stringify(sub.body)).toBe(201);

    const { guest, session, table } = await seatedGuest('panel-push');
    const call = (await api('POST', `/api/v1/sessions/${session.id}/waiter-calls`, { token: guest.token, body: { reason: 'bill' } })).body.waiter_call;
    const pushed = await outbox({ channel: 'push', recipient: sub.body.subscription.id }, (m) => m.kind === 'WAITER_CALL' && m.body.includes(call.id));
    expect(pushed?.subject).toContain(String(table.number));

    expect((await api('DELETE', '/api/v1/me/push/subscriptions', { token: venue.ownerToken, body: { endpoint } })).body).toEqual({ ok: true, removed: 1 });
    await api('POST', `/api/v1/sessions/${session.id}/close`, { token: guest.token });
  });
});

describe('staff onboarding (№15)', () => {
  /** The token of the last invitation emailed to `email` (the development outbox keeps the link). */
  async function invitationToken(email: string): Promise<string> {
    const mail = await outbox({ channel: 'email', recipient: email, kind: 'staff_invite' }, () => true);
    const token = /\/staff\/join\?invite=([A-Za-z0-9_-]+)/.exec(mail?.body ?? '')?.[1];
    expect(token, JSON.stringify(mail)).toBeTruthy();
    return token!;
  }

  it('emails a link to a new address; the person signs up from it and joins', async () => {
    const email = `panel-new-${Date.now()}@example.md`;
    const invited = await api('POST', team('/staff/invite'), { token: venue.ownerToken, body: { email, name: 'Ion', role: 'waiter', locale: 'ro' } });
    expect(invited.status, JSON.stringify(invited.body)).toBe(201);
    expect(invited.body.staff).toMatchObject({ status: 'INVITED', invited_at: expect.any(String), invite_expires_at: expect.any(String) });
    const mail = await outbox({ channel: 'email', recipient: email, kind: 'staff_invite' }, () => true);
    expect(mail.subject).toContain('Invitație');
    const token = await invitationToken(email);

    const preview = await api('POST', '/api/v1/staff/invites/preview', { body: { token } });
    expect(preview.status).toBe(200);
    expect(preview.body.invite).toMatchObject({ venue_id: venue.venueId, role: 'waiter', email, name: 'Ion', account_exists: false, venue_name: { ru: expect.any(String) } });
    expect((await api('POST', '/api/v1/staff/invites/preview', { body: { token: 'x'.repeat(43) } })).status).toBe(404);
    expect((await api('POST', team(`/staff/${invited.body.staff.id}/resend-invite`), { token: venue.ownerToken, body: {} })).body.error).toBe('too_soon');

    const joined = await api('POST', '/api/v1/staff/accept-invite', { body: { token, first_name: 'Ion', last_name: 'Rusu', password: 'secret123' } });
    expect(joined.status, JSON.stringify(joined.body)).toBe(201);
    expect(joined.body).toMatchObject({ token: expect.any(String), user: { email, role: 'staff', email_verified: true }, staff: { status: 'ACTIVE', accepted_at: expect.any(String) } });
    expect((await api('GET', '/api/v1/staff/waiter-calls', { token: joined.body.token, query: { venue_id: venue.venueId } })).status).toBe(200);
    expect((await api('POST', '/api/v1/staff/invites/preview', { body: { token } })).body.error).toBe('invite_used');
    expect((await api('POST', '/api/v1/staff/accept-invite', { body: { token, first_name: 'X', password: 'secret123' } })).body.error).toBe('invite_used');
  });

  it('a signed-in person accepts only an invitation to their own address', async () => {
    const someone = await newGuest('panel-other');
    const email = `panel-own-${Date.now()}@example.md`;
    await api('POST', team('/staff/invite'), { token: venue.ownerToken, body: { email } });
    const token = await invitationToken(email);
    const wrong = await api('POST', '/api/v1/staff/invites/accept', { token: someone.token, body: { token } });
    expect(wrong.status).toBe(403);
    expect(wrong.body.error).toBe('email_mismatch');
    expect((await api('POST', '/api/v1/staff/accept-invite', { body: { token, password: 'secret123' } })).body.error).toBe('first_name_required');
  });

  /** The newest notification of a kind to a user, waiting a little. */
  async function told(token: string, match: (n: any) => boolean) {
    for (let i = 0; i < 20; i++) {
      const res = await api('GET', '/api/v1/me/notifications', { token });
      const found = res.body.notifications?.find(match);
      if (found) return found;
      await new Promise((r) => setTimeout(r, 250));
    }
    return undefined;
  }

  it('an existing account is asked first: it sees who invites and joins only on «Принять»', async () => {
    const guest = await newGuest('panel-known');
    const invited = await api('POST', team('/staff/invite'), { token: venue.ownerToken, body: { email: guest.email, role: 'waiter' } });
    expect(invited.status, JSON.stringify(invited.body)).toBe(201);
    expect(invited.body.staff).toMatchObject({ status: 'INVITED', name: 'Test Guest', invite_expires_at: expect.any(String) });
    expect(invited.body.staff.user_id).toBeUndefined();
    expect(await told(guest.token, (n) => n.kind === 'STAFF_INVITED' && n.venue_id === venue.venueId)).toBeTruthy();
    // Not on the team yet: no access, and the person is not staff.
    expect((await api('GET', '/api/v1/staff/waiter-calls', { token: guest.token, query: { venue_id: venue.venueId } })).status).toBe(403);
    expect((await api('GET', '/api/v1/me', { token: guest.token })).body.user.role).toBe('guest');

    // The app lists the open invitation; the email link shows the same.
    const mine = await api('GET', '/api/v1/staff/invites', { token: guest.token });
    expect(mine.status).toBe(200);
    expect(mine.body.invites).toEqual([
      expect.objectContaining({ id: invited.body.staff.id, venue_id: venue.venueId, role: 'waiter', invited_by_name: 'Owner Test', account_exists: true, venue_name: { ru: expect.any(String), en: expect.any(String), ro: expect.any(String) } }),
    ]);
    const token = await invitationToken(guest.email);
    const preview = await api('POST', '/api/v1/staff/invites/preview', { body: { token } });
    expect(preview.body.invite).toMatchObject({ id: invited.body.staff.id, email: guest.email, invited_by_name: 'Owner Test', account_exists: true, expires_at: expect.any(String) });

    const accepted = await api('POST', '/api/v1/staff/invites/accept', { token: guest.token, body: { token } });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(accepted.body.staff).toMatchObject({ status: 'ACTIVE', user_id: guest.user.id, accepted_at: expect.any(String) });
    expect((await api('GET', '/api/v1/staff/waiter-calls', { token: guest.token, query: { venue_id: venue.venueId } })).status).toBe(200);
    expect(await told(venue.ownerToken, (n) => n.kind === 'STAFF_INVITE_ACCEPTED' && n.staff_name === 'Test Guest' && n.venue_id === venue.venueId)).toBeTruthy();
    const audit = await api('GET', '/api/v1/admin/audit', { token: admin, query: { target_type: 'staff_member', target_id: invited.body.staff.id } });
    expect(audit.body.audit).toEqual([expect.objectContaining({ action: 'staff.invite_accepted', actor_user_id: guest.user.id, after: expect.objectContaining({ status: 'ACTIVE', venue_id: venue.venueId }) })]);

    // A used link says so, whichever way it is opened again.
    expect((await api('POST', '/api/v1/staff/invites/preview', { body: { token } })).body.error).toBe('invite_used');
    expect((await api('POST', '/api/v1/staff/invites/accept', { token: guest.token, body: { token } })).body.error).toBe('invite_used');
    expect((await api('POST', '/api/v1/staff/invites/decline', { body: { token } })).body.error).toBe('invite_used');
    expect((await api('GET', '/api/v1/staff/invites', { token: guest.token })).body.invites).toEqual([]);
  });

  it('«Отклонить» by the link: the owner is told, the link says declined, no place on the team', async () => {
    const guest = await newGuest('panel-no');
    const invited = await api('POST', team('/staff/invite'), { token: venue.ownerToken, body: { email: guest.email, name: 'Vasile' } });
    const token = await invitationToken(guest.email);

    // No sign-in needed to say no.
    const declined = await api('POST', '/api/v1/staff/invites/decline', { body: { token } });
    expect(declined.status, JSON.stringify(declined.body)).toBe(200);
    expect(declined.body.staff).toMatchObject({ id: invited.body.staff.id, status: 'DECLINED' });
    expect(await told(venue.ownerToken, (n) => n.kind === 'STAFF_INVITE_DECLINED' && n.staff_name === 'Vasile')).toBeTruthy();
    const audit = await api('GET', '/api/v1/admin/audit', { token: admin, query: { target_type: 'staff_member', target_id: invited.body.staff.id } });
    expect(audit.body.audit).toEqual([expect.objectContaining({ action: 'staff.invite_declined', actor_user_id: guest.user.id })]);

    for (const res of [
      await api('POST', '/api/v1/staff/invites/preview', { body: { token } }),
      await api('POST', '/api/v1/staff/invites/accept', { token: guest.token, body: { token } }),
      await api('POST', `/api/v1/staff/invites/${invited.body.staff.id}/accept`, { token: guest.token }),
      await api('POST', '/api/v1/staff/invites/decline', { body: { token } }),
    ]) {
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('invite_declined');
    }
    expect((await api('GET', '/api/v1/staff/waiter-calls', { token: guest.token, query: { venue_id: venue.venueId } })).status).toBe(403);
    const list = await api('GET', team('/staff'), { token: venue.ownerToken });
    expect(list.body.staff.find((m: any) => m.id === invited.body.staff.id)).toMatchObject({ status: 'DECLINED' });
    expect((await api('POST', team('/shifts'), { token: venue.ownerToken, body: { staff_id: invited.body.staff.id, date: chisinauDate(6), start_time: '10:00', end_time: '16:00' } })).body.error).toBe('staff_inactive');

    // The owner may ask again, once the minute between emails has passed.
    const again = await api('POST', team('/staff/invite'), { token: venue.ownerToken, body: { email: guest.email } });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ error: 'too_soon', retry_after: expect.any(Number) });
    expect((await api('POST', team(`/staff/${invited.body.staff.id}/resend-invite`), { token: venue.ownerToken, body: {} })).body.error).toBe('too_soon');
  });

  it('«Отклонить» from the list of one\'s invitations; nobody else can answer for the person', async () => {
    const guest = await newGuest('panel-list');
    const stranger = await newGuest('panel-stranger');
    const invited = await api('POST', team('/staff/invite'), { token: venue.ownerToken, body: { email: guest.email } });
    const id = invited.body.staff.id;
    expect((await api('POST', `/api/v1/staff/invites/${id}/decline`, { token: stranger.token })).body.error).toBe('invite_not_found');
    expect((await api('POST', `/api/v1/staff/invites/${id}/accept`, { token: stranger.token })).status).toBe(403);
    expect((await api('GET', '/api/v1/staff/invites', { token: stranger.token })).body.invites).toEqual([]);
    expect((await api('GET', '/api/v1/staff/invites')).status).toBe(401);

    const declined = await api('POST', `/api/v1/staff/invites/${id}/decline`, { token: guest.token });
    expect(declined.status, JSON.stringify(declined.body)).toBe(200);
    expect(declined.body.staff.status).toBe('DECLINED');
    expect((await api('GET', '/api/v1/staff/invites', { token: guest.token })).body.invites).toEqual([]);
    expect((await api('POST', `/api/v1/staff/invites/${id}/accept`, { token: guest.token })).body.error).toBe('invite_declined');
  });

  it('the shift QR: a request the owner approves in one click', async () => {
    const qr = await api('GET', team('/staff/qr-invite'), { token: venue.ownerToken });
    expect(qr.status).toBe(200);
    expect(qr.body).toMatchObject({ venue_id: venue.venueId, token: expect.any(String), url: expect.stringContaining('/staff/join?qr='), expires_at: expect.any(String) });
    expect((await api('GET', team('/staff/qr-invite'), { token: waiter.token })).status).toBe(403);

    const guest = await newGuest('panel-qr');
    expect((await api('POST', '/api/v1/staff/request-join', { token: guest.token, body: { qr: 'forged.code.x' } })).body.error).toBe('invalid_qr');
    const asked = await api('POST', '/api/v1/staff/request-join', { token: guest.token, body: { qr: qr.body.token, name: 'Mihai' } });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    expect(asked.body.staff).toMatchObject({ status: 'PENDING_APPROVAL', name: 'Mihai', user_id: guest.user.id });
    expect((await api('POST', '/api/v1/staff/request-join', { token: guest.token, body: { qr: qr.body.token } })).body.staff.id).toBe(asked.body.staff.id);
    // No access and no shifts until approved.
    expect((await api('GET', '/api/v1/staff/waiter-calls', { token: guest.token, query: { venue_id: venue.venueId } })).status).toBe(403);
    expect((await api('POST', team('/shifts'), { token: venue.ownerToken, body: { staff_id: asked.body.staff.id, date: chisinauDate(6), start_time: '10:00', end_time: '16:00' } })).body.error).toBe('staff_inactive');
    const told = await api('GET', '/api/v1/me/notifications', { token: venue.ownerToken });
    expect(told.body.notifications.some((n: any) => n.kind === 'STAFF_JOIN_REQUESTED' && n.staff_name === 'Mihai')).toBe(true);

    const approved = await api('POST', team(`/staff/${asked.body.staff.id}/approve`), { token: venue.ownerToken, body: { role: 'waiter' } });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.staff).toMatchObject({ status: 'ACTIVE', role: 'waiter' });
    expect((await api('GET', '/api/v1/staff/waiter-calls', { token: guest.token, query: { venue_id: venue.venueId } })).status).toBe(200);
    expect((await api('POST', '/api/v1/staff/request-join', { token: guest.token, body: { qr: qr.body.token } })).body.error).toBe('already_member');
    expect((await api('POST', team(`/staff/${asked.body.staff.id}/approve`), { token: venue.ownerToken, body: {} })).body.error).toBe('invalid_status');

    const stranger = await newGuest('panel-qr-no');
    const other = await api('POST', '/api/v1/staff/request-join', { token: stranger.token, body: { qr: qr.body.token } });
    const declined = await api('POST', team(`/staff/${other.body.staff.id}/decline`), { token: venue.ownerToken });
    expect(declined.body).toEqual({ ok: true });
    const list = await api('GET', team('/staff'), { token: venue.ownerToken });
    expect(list.body.staff.some((m: any) => m.id === other.body.staff.id)).toBe(false);
  });
});
