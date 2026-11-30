import { signQr } from '../../src/core/qr/qr-token.js';
import { api, DEMO, freeSlot, login, newGuest, newOwner, publishedVenue, VENUE_PROFILE } from './client.js';

// Fixes from the backend audit (2026-11-30): forged QR codes, moderation states,
// change-request checks and the limit on password checks.

let venue: Awaited<ReturnType<typeof publishedVenue>>;
let appId: string;
beforeAll(async () => {
  venue = await publishedVenue();
  const apps = await api('GET', '/api/v1/restaurant/applications', { token: venue.ownerToken });
  appId = apps.body.applications.find((a: any) => a.venue_id === venue.venueId || a.status === 'PUBLISHED').id;
});

async function freeTable(): Promise<any> {
  const res = await api('GET', `/api/v1/restaurant/venues/${venue.venueId}/qr`, { token: venue.ownerToken });
  return res.body.tables.find((t: any) => t.status === 'FREE');
}

describe('table QR codes', () => {
  it('only the stored token opens a table: not "venue:table", not a code signed with the public default key', async () => {
    const guest = await newGuest('qr-forge');
    const table = await freeTable();
    for (const token of [`${venue.venueId}:${table.id}`, signQr('', venue.venueId, table.id), 'demo']) {
      const res = await api('POST', '/api/v1/sessions/qr', { token: guest.token, body: { venue_id: venue.venueId, table_id: table.id, token } });
      expect(res.status, token).toBe(400);
      expect(res.body.error).toBe('invalid_qr_token');
    }
  });

  it('regenerating the codes revokes the printed ones', async () => {
    const guest = await newGuest('qr-rotate');
    const before = await freeTable();
    const rotated = await api('POST', `/api/v1/restaurant/venues/${venue.venueId}/qr/regenerate`, { token: venue.ownerToken });
    expect(rotated.status).toBe(200);
    const after = rotated.body.tables.find((t: any) => t.id === before.id);
    const old = await api('POST', '/api/v1/sessions/qr', { token: guest.token, body: { venue_id: venue.venueId, table_id: before.id, token: before.qr_token } });
    expect(old.status).toBe(400);
    const scan = await api('POST', '/api/v1/sessions/qr', { token: guest.token, body: { venue_id: venue.venueId, table_id: after.id, token: after.qr_token } });
    expect(scan.status, JSON.stringify(scan.body)).toBe(201);
    await api('POST', `/api/v1/sessions/${scan.body.session.id}/close`, { token: guest.token });
  });
});

describe('moderation', () => {
  it('a draft cannot be approved, a published application cannot be reviewed again', async () => {
    const admin = await login(DEMO.admin.email, DEMO.admin.password);
    const owner = await newOwner();
    const draft = await api('POST', '/api/v1/restaurant/applications', { token: owner.token });
    const approveDraft = await api('POST', `/api/v1/admin/applications/${draft.body.application.id}/review`, { token: admin, body: { status: 'APPROVED' } });
    expect(approveDraft.status).toBe(409);
    expect(approveDraft.body.error).toBe('invalid_status');

    const rejectPublished = await api('POST', `/api/v1/admin/applications/${appId}/review`, { token: admin, body: { status: 'REJECTED', reject_reason: 'test' } });
    expect(rejectPublished.status).toBe(409);
    expect((await api('GET', `/api/v1/restaurant/applications/${appId}`, { token: venue.ownerToken })).body.application.status).toBe('PUBLISHED');
  });

  it('change requests are checked like edits and cannot empty the name', async () => {
    for (const patch of [{ website: 'javascript:alert(1)' }, { price_level: 99 }, { name: { ru: '', en: '', ro: '' } }, { city_id: 'city-nowhere' }]) {
      const res = await api('POST', `/api/v1/restaurant/applications/${appId}/change-requests`, { token: venue.ownerToken, body: patch });
      expect(res.status, JSON.stringify(patch)).toBe(400);
      expect(res.body.error).toBe('invalid_fields');
    }
  });

  it('an approved change request changes only its fields on the live venue', async () => {
    const admin = await login(DEMO.admin.email, DEMO.admin.password);
    const change = await api('POST', `/api/v1/restaurant/applications/${appId}/change-requests`, { token: venue.ownerToken, body: { hours_text: 'Пн–Вс 12:00–23:00' } });
    expect(change.status).toBe(201);
    const approved = await api('POST', `/api/v1/admin/change-requests/${change.body.change_request.id}/review`, { token: admin, body: { status: 'APPROVED' } });
    expect(approved.status).toBe(200);
    const live = (await api('GET', `/api/v1/venues/${venue.venueId}`)).body.venue;
    expect(live.hours_text).toBe('Пн–Вс 12:00–23:00');
    expect(live.name).toEqual(VENUE_PROFILE.name);
  });
});

describe('password checks are rate limited', () => {
  it('PATCH /me/password answers 429 after 10 tries from one address', async () => {
    const guest = await newGuest('pw-limit');
    // A separate client address (the API trusts X-Forwarded-For from nginx) keeps other suites' budget intact.
    const headers = { 'X-Forwarded-For': `198.51.100.${(process.pid % 200) + 1}` };
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const res = await api('PATCH', '/api/v1/me/password', { token: guest.token, headers, body: { old_password: `wrong-${i}`, new_password: 'another123' } });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 10).every((s) => s !== 429), statuses.join(',')).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});

describe('database connections', () => {
  it('25 concurrent preorder saves all succeed (no transaction waits for a second pooled connection)', async () => {
    const t = (s: string) => ({ ru: s, en: s, ro: s });
    const dish = await api('POST', `/api/v1/restaurant/venues/${venue.venueId}/menu`, { token: venue.ownerToken, body: { category: t('Main'), name: t('Placinta'), price: 45 } });
    expect(dish.status, JSON.stringify(dish.body)).toBe(200);
    const guest = await newGuest('pool');
    const slot = await freeSlot(venue.venueId, 2);
    const booking = await api('POST', '/api/v1/reservations', { token: guest.token, body: { venue_id: venue.venueId, table_id: slot.table_id, guests: 2, reserved_for: slot.starts_at } });
    expect(booking.status, JSON.stringify(booking.body)).toBe(201);
    const id = booking.body.reservation.id;
    const saves = await Promise.all(
      Array.from({ length: 25 }, (_, i) => api('PUT', `/api/v1/reservations/${id}/preorder`, { token: guest.token, body: { items: [{ menu_item_id: dish.body.item.id, qty: 1 + (i % 3) }] } })),
    );
    expect(saves.map((r) => r.status)).toEqual(Array(25).fill(200));
  });
});
