import { createHmac } from 'node:crypto';
import { api, localTime, newGuest, newOwner, pngBlob, publishedVenue, VENUE_PROFILE as profile } from './client.js';

// TWENTY_PLAN T3: the team's buttons in the CRM. The test API runs with
// TWENTY_ACTIONS_SECRET=contract-actions-secret-0123 and
// TWENTY_ACTOR_EMAILS=crm-team@seatiko.test=admin@seatiko.local.
const SECRET = process.env.CONTRACT_TWENTY_ACTIONS_SECRET ?? 'contract-actions-secret-0123';
const TEAM = 'crm-team@seatiko.test';

function act(body: Record<string, unknown>, opts: { secret?: string; timestamp?: string } = {}) {
  const payload = { actor_email: TEAM, ...body };
  const timestamp = opts.timestamp ?? String(Date.now());
  // The client sends JSON.stringify(payload): the same bytes are signed here.
  const signature = createHmac('sha256', opts.secret ?? SECRET).update(`${timestamp}:${JSON.stringify(payload)}`).digest('hex');
  return api('POST', '/api/v1/integrations/twenty/actions', { body: payload, headers: { 'X-Seatiko-Timestamp': timestamp, 'X-Seatiko-Signature': signature } });
}

const app = (path = '') => (id: string) => `/api/v1/restaurant/applications/${id}${path}`;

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

describe('CRM actions (T3)', () => {
  it('needs a valid signature, a Seatiko admin and a reason where one is read', async () => {
    const { id } = await submitted();
    expect((await act({ action: 'application.take', id }, { secret: 'wrong-secret-0000' })).body.error).toBe('invalid_signature');
    expect((await act({ action: 'application.take', id }, { timestamp: String(Date.now() - 10 * 60_000) })).status).toBe(401);
    expect((await act({ action: 'application.take', id, actor_email: 'stranger@seatiko.test' })).body.error).toBe('actor_not_admin');
    expect((await act({ action: 'application.reject', id })).body.error).toBe('reason_required');
    expect((await act({ action: 'application.erase', id })).body.error).toBe('invalid_action');
  });

  it('moderates an application as the mapped admin, through the same rules as /admin', async () => {
    const { owner, id } = await submitted();
    const take = await act({ action: 'application.take', id });
    expect(take.status, JSON.stringify(take.body)).toBe(200);
    expect(take.body).toMatchObject({ action: 'application.take', result: { status: 'UNDER_REVIEW' } });
    expect((await act({ action: 'application.publish', id })).body.error).toBe('not_approvable');
    expect((await act({ action: 'application.approve', id })).body.result.status).toBe('APPROVED');
    const published = await act({ action: 'application.publish', id });
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    expect(published.body.result.venue_id).toBeTruthy();
    const mine = (await api('GET', app()(id), { token: owner.token })).body.application;
    expect(mine).toMatchObject({ status: 'PUBLISHED', venue_id: published.body.result.venue_id });
  });

  it('rejects with the reason the owner reads', async () => {
    const { owner, id } = await submitted();
    await act({ action: 'application.take', id });
    expect((await act({ action: 'application.reject', id, reason: 'Нет фото зала' })).body.result.status).toBe('REJECTED');
    expect((await api('GET', app()(id), { token: owner.token })).body.application).toMatchObject({ status: 'REJECTED', reject_reason: 'Нет фото зала' });
  });

  it('decides a profile change request', async () => {
    const venue = await publishedVenue();
    const asked = await api('POST', app('/change-requests')(venue.appId), { token: venue.ownerToken, body: { hours_text: 'Пн–Вс 10:00–23:00' } });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    const ok = await act({ action: 'change.approve', id: asked.body.change_request.id, reason: 'Проверили по телефону' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.result).toMatchObject({ status: 'APPROVED', note: 'Проверили по телефону' });
    expect((await api('GET', app()(venue.appId), { token: venue.ownerToken })).body.application.hours_text).toBe('Пн–Вс 10:00–23:00');
    expect((await act({ action: 'change.reject', id: asked.body.change_request.id })).body.error).toBe('conflict');
  });

  it('changes a booking through the booking service', async () => {
    const venue = await publishedVenue();
    const guest = await newGuest('crm-action');
    const booked = await api('POST', '/api/v1/reservations', { token: guest.token, body: { venue_id: venue.venueId, table_id: venue.tables[1].id, guests: 2, reserved_for: localTime(1, '19:00') } });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const id = booked.body.reservation.id;
    expect((await act({ action: 'reservation.cancel', id })).body.error).toBe('reason_required');
    const cancelled = await act({ action: 'reservation.cancel', id, reason: 'Зал закрыт на мероприятие' });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    const list = (await api('GET', '/api/v1/reservations', { token: guest.token })).body.reservations;
    expect(list.find((r: any) => r.id === id)).toMatchObject({ status: 'CANCELLED' });
  });
});
