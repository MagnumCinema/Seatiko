import { api, DEMO, login, newOwner, pngBlob, VENUE_PROFILE as profile } from './client.js';

// BACKEND_TASKS №19 (withdrawal, review fields), №49 (photos through moderation), №50 (withdraw a
// submitted application, change requests of an approved one).

let admin: string;
beforeAll(async () => {
  admin = await login(DEMO.admin.email, DEMO.admin.password);
});

const app = (path = '') => (id: string) => `/api/v1/restaurant/applications/${id}${path}`;

/** An owner and an application filled with the contract profile and one photo, submitted. */
async function submitted() {
  const owner = await newOwner();
  const id = (await api('POST', '/api/v1/restaurant/applications', { token: owner.token })).body.application.id;
  await api('PATCH', app()(id), { token: owner.token, body: profile });
  const form = new FormData();
  form.append('photo', pngBlob(), 'front.png');
  const photo = (await api('POST', app('/photos')(id), { token: owner.token, form })).body.url;
  const res = await api('POST', app('/submit')(id), { token: owner.token });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { owner, id, photo };
}

const review = (id: string, status: string, extra: Record<string, string> = {}) =>
  api('POST', `/api/v1/admin/applications/${id}/review`, { token: admin, body: { status, ...extra } });

async function changePhoto(token: string, id: string): Promise<string> {
  const form = new FormData();
  form.append('photo', pngBlob(8, 8), 'terrace.png');
  const res = await api('POST', app('/change-photos')(id), { token, form });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.url;
}

describe('withdrawing a submitted application (№50)', () => {
  it('goes back to draft until a moderator starts, and is journaled', async () => {
    const { owner, id } = await submitted();
    const back = await api('POST', app('/withdraw')(id), { token: owner.token });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(back.body.application.status).toBe('DRAFT');
    expect((await api('PATCH', app()(id), { token: owner.token, body: { phone: '+37369000002' } })).status).toBe(200);
    expect((await api('POST', app('/withdraw')(id), { token: owner.token })).body.error).toBe('not_withdrawable');
    const journal = (await api('GET', app('/activity')(id), { token: owner.token })).body.activity;
    expect(journal.some((e: any) => e.action === 'APPLICATION_WITHDRAWN')).toBe(true);

    await api('POST', app('/submit')(id), { token: owner.token });
    await review(id, 'UNDER_REVIEW');
    const late = await api('POST', app('/withdraw')(id), { token: owner.token });
    expect(late.status).toBe(409);
    expect(late.body.error).toBe('not_withdrawable');
    expect((await api('POST', app('/withdraw')(id), { token: (await newOwner()).token })).status).toBe(403);
  });
});

describe('change requests of approved and published venues (№19, №49, №50)', () => {
  it('lets an approved venue ask for changes before publication; dates of review and publication', async () => {
    const { owner, id } = await submitted();
    await review(id, 'UNDER_REVIEW');
    const approved = await review(id, 'APPROVED');
    expect(approved.body.application.reviewed_at).toEqual(expect.any(String));

    const asked = await api('POST', app('/change-requests')(id), { token: owner.token, body: { hours_text: 'Пн–Вс 09:00–21:00' } });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    const listed = (await api('GET', '/api/v1/admin/change-requests', { token: admin })).body.change_requests.find((c: any) => c.id === asked.body.change_request.id);
    expect(listed).toMatchObject({ application_name: profile.name, changes: [{ field: 'hours', before: profile.hours_text, after: 'Пн–Вс 09:00–21:00' }] });

    const ok = await api('POST', `/api/v1/admin/change-requests/${asked.body.change_request.id}/review`, { token: admin, body: { status: 'APPROVED', note: 'Ок, до открытия' } });
    expect(ok.status).toBe(200);
    expect(ok.body.change_request).toMatchObject({ status: 'APPROVED', note: 'Ок, до открытия', reviewed_at: expect.any(String), reviewed_by: expect.any(String) });
    expect((await api('GET', app()(id), { token: owner.token })).body.application.hours_text).toBe('Пн–Вс 09:00–21:00');

    const published = await api('POST', `/api/v1/admin/applications/${id}/publish`, { token: admin });
    expect(published.body.application.published_at).toEqual(expect.any(String));
    expect((await api('GET', `/api/v1/venues/${published.body.venue_id}`)).body.venue.hours_text).toBe('Пн–Вс 09:00–21:00');
  });

  it('adds and takes down photos of a published venue only after approval', async () => {
    const { owner, id, photo } = await submitted();
    await review(id, 'UNDER_REVIEW');
    await review(id, 'APPROVED');
    const venueId = (await api('POST', `/api/v1/admin/applications/${id}/publish`, { token: admin })).body.venue_id;

    // The old photo routes stay closed after publication.
    const closed = new FormData();
    closed.append('photo', pngBlob(), 'x.png');
    expect((await api('POST', app('/photos')(id), { token: owner.token, form: closed })).status).toBe(409);

    const first = await changePhoto(owner.token, id);
    const second = await changePhoto(owner.token, id);
    expect((await api('POST', app('/change-requests')(id), { token: owner.token, body: { add_photos: ['https://elsewhere.test/x.jpg'] } })).body.error).toBe('invalid_photos');
    expect((await api('POST', app('/change-requests')(id), { token: owner.token, body: { remove_photos: [photo] } })).body.error).toBe('photo_required');

    const asked = await api('POST', app('/change-requests')(id), { token: owner.token, body: { add_photos: [first, second], remove_photos: [photo] } });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    // Nothing is live until the moderator says so.
    expect((await api('GET', `/api/v1/venues/${venueId}`)).body.venue.photo_urls).toEqual([photo]);

    const ok = await api('POST', `/api/v1/admin/change-requests/${asked.body.change_request.id}/review`, { token: admin, body: { status: 'APPROVED' } });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const venue = (await api('GET', `/api/v1/venues/${venueId}`)).body.venue;
    expect(venue.photo_urls).toEqual([first, second]);
    expect(venue.image_url).toBe(first);
    const journal = (await api('GET', '/api/v1/restaurant/activity', { token: owner.token, query: { venue_id: id, type: 'PROFILE_CHANGE_APPROVED' } })).body.activity;
    expect(journal[0].changes).toEqual([
      { field: 'photos', before: photo, after: null },
      { field: 'photos', before: null, after: first },
      { field: 'photos', before: null, after: second },
    ]);
  });

  it('lets the owner withdraw a pending request, once', async () => {
    const { owner, id } = await submitted();
    await review(id, 'UNDER_REVIEW');
    await review(id, 'APPROVED');
    const asked = (await api('POST', app('/change-requests')(id), { token: owner.token, body: { phone: '+37369000009', add_photos: [await changePhoto(owner.token, id)] } })).body.change_request;

    expect((await api('DELETE', app(`/change-requests/${asked.id}`)(id), { token: (await newOwner()).token })).status).toBe(403);
    const gone = await api('DELETE', app(`/change-requests/${asked.id}`)(id), { token: owner.token });
    expect(gone.status, JSON.stringify(gone.body)).toBe(200);
    expect(gone.body.change_request).toMatchObject({ status: 'WITHDRAWN', reviewed_at: expect.any(String) });
    expect((await api('DELETE', app(`/change-requests/${asked.id}`)(id), { token: owner.token })).body.error).toBe('not_pending');
    expect((await api('POST', `/api/v1/admin/change-requests/${asked.id}/review`, { token: admin, body: { status: 'APPROVED' } })).status).toBe(409);
    expect((await api('DELETE', app('/change-requests/nope')(id), { token: owner.token })).status).toBe(404);

    const journal = (await api('GET', '/api/v1/restaurant/activity', { token: owner.token, query: { venue_id: id, type: 'PROFILE_CHANGE_WITHDRAWN' } })).body.activity;
    expect(journal[0]).toMatchObject({ change_request_id: asked.id });
  });
});
