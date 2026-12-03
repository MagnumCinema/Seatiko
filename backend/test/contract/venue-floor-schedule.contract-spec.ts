import { api, BASE_URL, chisinauDate, DEMO, login, newGuest, newOwner, pngBlob, publishedVenue, VENUE_PROFILE } from './client.js';

// BACKEND_TASKS №25 (photo order, cover), №28 (floor layout, draft floor plan), №31 (min staffing),
// №32 (opening hours, shift series), №51 (files of a deleted application), №62 (free-by estimate, banquet contacts).

const restaurant = (id: string) => `/api/v1/restaurant/venues/${id}`;
const application = (id: string) => `/api/v1/restaurant/applications/${id}`;

const LAYOUT = {
  v: 1,
  zones: {
    hall: { bar: { x: 0.05, y: 0.1, w: 0.2, h: 0.15 }, kitchen: null, entrance: { side: 'left', at: 0.5 } },
    terrace: { bar: null, kitchen: null, entrance: { side: 'top', at: 0.25 } },
  },
  rot: { '1': 90, '7': 90 },
};

async function draft() {
  const owner = await newOwner();
  const created = await api('POST', '/api/v1/restaurant/applications', { token: owner.token });
  const appId = created.body.application.id as string;
  await api('PATCH', application(appId), { token: owner.token, body: VENUE_PROFILE });
  return { owner, appId };
}

async function addPhoto(token: string, appId: string): Promise<string> {
  const form = new FormData();
  form.append('photo', pngBlob(), 'p.png');
  const res = await api('POST', `${application(appId)}/photos`, { token, form });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.url;
}

async function publish(token: string, appId: string): Promise<string> {
  const admin = await login(DEMO.admin.email, DEMO.admin.password);
  expect((await api('POST', `${application(appId)}/submit`, { token })).status).toBe(200);
  for (const status of ['UNDER_REVIEW', 'APPROVED']) await api('POST', `/api/v1/admin/applications/${appId}/review`, { token: admin, body: { status } });
  const published = await api('POST', `/api/v1/admin/applications/${appId}/publish`, { token: admin });
  expect(published.status, JSON.stringify(published.body)).toBe(200);
  return published.body.venue_id;
}

describe('floor plan before publication and the layout (№28)', () => {
  it('a draft keeps its tables, QR codes and layout, and publication carries them over', async () => {
    const { owner, appId } = await draft();
    const first = await api('GET', `${restaurant(appId)}/qr`, { token: owner.token });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.tables.length).toBe(9);
    expect(first.body.tables[0]).toMatchObject({ venue_id: appId, number: 1, status: 'FREE', rotation: 0 });
    expect(first.body.tables[0].qr_token).toBeTruthy();
    expect(first.body.floor_layout).toBeNull();

    // The same call again gives the same plan (ids and tokens are kept).
    expect((await api('GET', `${restaurant(appId)}/qr`, { token: owner.token })).body.tables[0]).toEqual(first.body.tables[0]);

    const bad = await api('PUT', `${restaurant(appId)}/tables`, {
      token: owner.token,
      body: { tables: [{ number: 1, seats: 2, x: 0.3, y: 0.3 }], layout: { ...LAYOUT, rot: { '1': 45 } } },
    });
    expect(bad.status).toBe(400);
    const outside = await api('PUT', `${restaurant(appId)}/tables`, {
      token: owner.token,
      body: { tables: [{ number: 1, seats: 2, x: 0.3, y: 0.3 }], layout: { v: 1, zones: { hall: { bar: { x: 0.9, y: 0.1, w: 0.3, h: 0.1 }, kitchen: null, entrance: { side: 'top', at: 0.5 } } } } },
    });
    expect(outside.status).toBe(400);
    const dup = await api('PUT', `${restaurant(appId)}/tables`, { token: owner.token, body: { tables: [{ number: 1, seats: 2 }, { number: 1, seats: 4 }] } });
    expect(dup.body.error).toBe('duplicate_table_number');

    const saved = await api('PUT', `${restaurant(appId)}/tables`, {
      token: owner.token,
      body: {
        tables: [
          { number: 1, seats: 2, x: 0.3, y: 0.3, zone: 'hall' },
          { number: 2, seats: 4, x: 0.6, y: 0.3, zone: 'terrace' },
        ],
        layout: LAYOUT,
      },
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.tables.map((t: any) => [t.number, t.rotation])).toEqual([
      [1, 90],
      [2, 0],
    ]);
    // Rotation of a table that does not exist (7) is dropped.
    expect(saved.body.floor_layout).toEqual({ ...LAYOUT, rot: { '1': 90 } });
    expect(saved.body.tables[0].id).toBe(first.body.tables[0].id);
    expect(saved.body.tables[0].qr_token).toBe(first.body.tables[0].qr_token);

    // The public preview of the draft shows its plan.
    const preview = await api('GET', `/api/v1/venues/${appId}/tables`);
    expect(preview.status).toBe(200);
    expect(preview.body.tables.map((t: any) => t.number)).toEqual([1, 2]);
    expect(preview.body.tables[0].qr_token).toBeUndefined();
    expect(preview.body.floor_layout.zones.hall.entrance).toEqual({ side: 'left', at: 0.5 });

    // Saving tables without a layout keeps the layout, minus the turn of a table that is gone.
    const kept = await api('PUT', `${restaurant(appId)}/tables`, { token: owner.token, body: { tables: [{ number: 2, seats: 4, x: 0.6, y: 0.3, zone: 'terrace' }] } });
    expect(kept.body.floor_layout).toEqual({ v: 1, zones: LAYOUT.zones });
    await api('PUT', `${restaurant(appId)}/tables`, {
      token: owner.token,
      body: { tables: [{ number: 1, seats: 2, x: 0.3, y: 0.3 }, { number: 2, seats: 4, x: 0.6, y: 0.3, zone: 'terrace' }], layout: LAYOUT },
    });
    const regenerated = await api('POST', `${restaurant(appId)}/qr/regenerate`, { token: owner.token });
    expect(regenerated.body.tables.find((t: any) => t.number === 2).qr_token).not.toBe(saved.body.tables[1].qr_token);

    // The schedule of a draft is reachable too (empty until shifts are planned).
    expect((await api('GET', `${restaurant(appId)}/shifts`, { token: owner.token })).status).toBe(200);
    expect((await api('GET', `${restaurant(appId)}/qr`, { token: (await newOwner()).token })).status).toBe(403);

    await addPhoto(owner.token, appId);
    const venueId = await publish(owner.token, appId);
    const live = await api('GET', `${restaurant(venueId)}/qr`, { token: owner.token });
    expect(live.body.tables.map((t: any) => [t.id, t.number, t.qr_token, t.rotation])).toEqual(regenerated.body.tables.map((t: any) => [t.id, t.number, t.qr_token, t.rotation]));
    expect(live.body.floor_layout).toEqual({ ...LAYOUT, rot: { '1': 90 } });
    const pub = await api('GET', `/api/v1/venues/${venueId}/tables`);
    expect(pub.body.floor_layout.zones.terrace.entrance.side).toBe('top');
    expect(pub.body.tables[0].rotation).toBe(90);

    // A code printed before publication names the application: it opens the table of the venue it became.
    const guest = await newGuest();
    const t2 = regenerated.body.tables.find((t: any) => t.number === 2);
    const scan = await api('POST', '/api/v1/sessions/qr', { token: guest.token, body: { venue_id: appId, table_id: t2.id, token: t2.qr_token } });
    expect(scan.status, JSON.stringify(scan.body)).toBe(201);
    expect(scan.body.session.venue_id).toBe(venueId);
    await api('POST', `/api/v1/sessions/${scan.body.session.id}/close`, { token: guest.token });
  });
});

describe('QR print sheet (№27)', () => {
  it('prints the codes as a PDF or an HTML page, with the floor plan, before and after publication', async () => {
    const { owner, appId } = await draft();
    await api('PUT', `${restaurant(appId)}/tables`, {
      token: owner.token,
      body: { tables: [{ number: 1, seats: 2, x: 0.3, y: 0.3 }, { number: 2, seats: 6, x: 0.6, y: 0.5, zone: 'terrace' }], layout: LAYOUT },
    });
    const pdf = await fetch(`${BASE_URL}${restaurant(appId)}/qr/print?plan=1&lang=ro`, {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toContain('application/pdf');
    expect(pdf.headers.get('content-disposition')).toContain('qr-ro.pdf');
    const bytes = Buffer.from(await pdf.arrayBuffer());
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(5_000);

    const html = await api('GET', `${restaurant(appId)}/qr/print`, { token: owner.token, query: { format: 'html', plan: 1, lang: 'en' } });
    expect(html.status).toBe(200);
    expect(html.headers.get('content-type')).toContain('text/html');
    expect(html.body).toContain('Table 2');
    expect(html.body).toContain('Floor plan');
    expect((html.body.match(/<svg/g) ?? []).length).toBe(2);

    expect((await api('GET', `${restaurant(appId)}/qr/print`, { token: owner.token, query: { format: 'png' } })).status).toBe(400);
    expect((await api('GET', `${restaurant(appId)}/qr/print`, { token: (await newOwner()).token })).status).toBe(403);
  });
});

describe('photo order and cover (№25)', () => {
  it('reorders photos and picks the cover, for a draft and for the live venue', async () => {
    const { owner, appId } = await draft();
    const a = await addPhoto(owner.token, appId);
    const b = await addPhoto(owner.token, appId);
    const c = await addPhoto(owner.token, appId);
    expect((await api('GET', application(appId), { token: owner.token })).body.application.cover_url).toBe(a);

    expect((await api('PATCH', `${application(appId)}/photos/order`, { token: owner.token, body: { photos: [b, a] } })).body.error).toBe('invalid_photos');
    expect((await api('PATCH', `${application(appId)}/photos/order`, { token: owner.token, body: { photos: [c, a, a] } })).body.error).toBe('invalid_photos');
    const ordered = await api('PATCH', `${application(appId)}/photos/order`, { token: owner.token, body: { photos: [c, a, b] } });
    expect(ordered.status, JSON.stringify(ordered.body)).toBe(200);
    expect(ordered.body.application).toMatchObject({ photo_urls: [c, a, b], cover_url: c });

    expect((await api('PATCH', `${application(appId)}/cover`, { token: owner.token, body: { url: '/uploads/other.jpg' } })).body.error).toBe('invalid_photos');
    expect((await api('PATCH', `${application(appId)}/cover`, { token: (await newOwner()).token, body: { url: b } })).status).toBe(403);
    const cover = await api('PATCH', `${application(appId)}/cover`, { token: owner.token, body: { url: b } });
    expect(cover.body.application).toMatchObject({ photo_urls: [c, a, b], cover_url: b });
    expect((await api('GET', `/api/v1/venues/${appId}`)).body.venue.image_url).toBe(b);

    const venueId = await publish(owner.token, appId);
    expect((await api('GET', `/api/v1/venues/${venueId}`)).body.venue).toMatchObject({ image_url: b, photo_urls: [c, a, b] });
    // Published: order and cover apply at once (the photos were moderated already).
    await api('PATCH', `${application(appId)}/photos/order`, { token: owner.token, body: { photos: [a, b, c] } });
    await api('PATCH', `${application(appId)}/cover`, { token: owner.token, body: { url: c } });
    expect((await api('GET', `/api/v1/venues/${venueId}`)).body.venue).toMatchObject({ image_url: c, photo_urls: [a, b, c] });
    const journal = (await api('GET', `${application(appId)}/activity`, { token: owner.token })).body.activity.map((e: any) => e.action);
    expect(journal).toEqual(expect.arrayContaining(['PHOTOS_REORDERED', 'COVER_CHANGED']));
  });
});

describe('banquet contacts and opening hours by day (№62, №32)', () => {
  it('keeps the contacts and builds hours_text from the hours; the venue gets both on publication', async () => {
    const { owner, appId } = await draft();
    expect((await api('PATCH', application(appId), { token: owner.token, body: { event_telegram: 'a b' } })).body.error).toBe('invalid_fields');
    expect((await api('PATCH', application(appId), { token: owner.token, body: { event_phone: 'call me' } })).body.error).toBe('invalid_fields');
    const week = [null, { open: '10:00', close: '23:00' }, { open: '10:00', close: '23:00' }, { open: '10:00', close: '23:00' }, { open: '10:00', close: '01:00' }, { open: '10:00', close: '23:00' }, { open: '10:00', close: '23:00' }];
    expect((await api('PATCH', application(appId), { token: owner.token, body: { opening_hours: { week: Array(7).fill(null) } } })).body.error).toBe('invalid_fields');
    expect((await api('PATCH', application(appId), { token: owner.token, body: { opening_hours: { week: week.map((d) => d && { ...d, open: '25:00' }) } } })).body.error).toBe('invalid_fields');

    // Every day of the next week opens, except a dated exception.
    const allWeek = Array(7).fill({ open: '10:00', close: '22:00' });
    const closedDay = chisinauDate(3);
    const saved = await api('PATCH', application(appId), {
      token: owner.token,
      body: { event_phone: '+373 69 123 456', event_telegram: '@seatiko_events', opening_hours: { week: allWeek, exceptions: [{ date: closedDay, closed: true, note: 'Праздник' }] } },
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.application).toMatchObject({ event_phone: '+373 69 123 456', event_telegram: 'seatiko_events', hours_text: 'Пн–Вс 10:00–22:00' });
    const withWeek = await api('PATCH', application(appId), { token: owner.token, body: { opening_hours: { week, exceptions: [] } } });
    expect(withWeek.body.application.hours_text).toBe('Пн выходной, Вт–Чт 10:00–23:00, Пт 10:00–01:00, Сб–Вс 10:00–23:00');
    await api('PATCH', application(appId), { token: owner.token, body: { opening_hours: { week: allWeek, exceptions: [{ date: closedDay, closed: true }] } } });

    await addPhoto(owner.token, appId);
    const venueId = await publish(owner.token, appId);
    await api('PUT', `${restaurant(venueId)}/tables`, { token: owner.token, body: { tables: [{ number: 1, seats: 4, x: 0.3, y: 0.3 }] } });
    const venue = (await api('GET', `/api/v1/venues/${venueId}`)).body.venue;
    expect(venue).toMatchObject({ phone: VENUE_PROFILE.phone, event_phone: '+373 69 123 456', event_telegram: 'seatiko_events' });
    expect(venue.opening_hours.exceptions).toEqual([{ date: closedDay, closed: true }]);

    const days = await api('GET', `/api/v1/venues/${venueId}/availability/days`, { query: { from: chisinauDate(2), to: chisinauDate(4) } });
    expect(days.body.days.map((d: any) => [d.date, d.open])).toEqual([
      [chisinauDate(2), true],
      [closedDay, false],
      [chisinauDate(4), true],
    ]);

    // Hours of a published venue change through a change request.
    const asked = await api('POST', `${application(appId)}/change-requests`, { token: owner.token, body: { opening_hours: { week, exceptions: [] }, event_telegram: 'seatiko_new' } });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    const admin = await login(DEMO.admin.email, DEMO.admin.password);
    expect((await api('POST', `/api/v1/admin/change-requests/${asked.body.change_request.id}/review`, { token: admin, body: { status: 'APPROVED' } })).status).toBe(200);
    expect((await api('GET', `/api/v1/venues/${venueId}`)).body.venue).toMatchObject({ event_telegram: 'seatiko_new', hours_text: withWeek.body.application.hours_text });
  });
});

describe('free-by estimate (№62)', () => {
  it('a seated table shows when it should be free; the board has no invented end', async () => {
    const venue = await publishedVenue();
    const table = venue.tables[0];
    const seated = await api('POST', `/api/v1/staff/tables/${table.id}/status`, { token: venue.ownerToken, body: { status: 'OCCUPIED' } });
    expect(seated.status, JSON.stringify(seated.body)).toBe(200);
    const tables = (await api('GET', `/api/v1/venues/${venue.venueId}/tables`)).body.tables;
    const t = tables.find((x: any) => x.id === table.id);
    expect(t.status).toBe('OCCUPIED');
    const free = new Date(t.estimated_free_at).getTime();
    // Seated just now: about one visit (90 min by default) from now.
    expect(free - Date.now()).toBeGreaterThan(80 * 60_000);
    expect(free - Date.now()).toBeLessThan(100 * 60_000);
    expect(tables.find((x: any) => x.id !== table.id).estimated_free_at).toBeUndefined();
    const slots = (await api('GET', `/api/v1/venues/${venue.venueId}/schedule`)).body.slots;
    const occ = slots.find((s: any) => s.kind === 'OCCUPIED' && s.table_id === table.id);
    expect(occ.ends_at).toBe(occ.estimated_free_at);
    expect(new Date(occ.estimated_free_at).getTime()).toBe(free);
  });
});

describe('minimum staffing per role (№31)', () => {
  it('is stored with the role and checked', async () => {
    const venue = await publishedVenue();
    const roles = (await api('GET', `${restaurant(venue.venueId)}/roles`, { token: venue.ownerToken })).body.roles;
    const waiter = roles.find((r: any) => r.key === 'waiter');
    expect(waiter.min_staffing).toEqual([]);
    const patch = (body: unknown) => api('PATCH', `${restaurant(venue.venueId)}/roles/${waiter.id}`, { token: venue.ownerToken, body });
    expect((await patch({ min_staffing: [{ days: [8], min: 1 }] })).body.error).toBe('invalid_min_staffing');
    expect((await patch({ min_staffing: [{ days: [1], from: '09:00', min: 1 }] })).body.error).toBe('invalid_min_staffing');
    expect((await patch({ min_staffing: [{ days: [1], min: 21 }] })).body.error).toBe('invalid_min_staffing');
    expect((await patch({ min_staffing: Array(7).fill({ days: [1], min: 1 }) })).body.error).toBe('invalid_min_staffing');
    const rules = [
      { id: 'r1', days: [5, 6, 5], from: '18:00', to: '23:00', min: 4 },
      { days: [1, 2, 3, 4, 5, 6, 7], min: 1 },
    ];
    const saved = await patch({ min_staffing: rules });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.role.min_staffing).toEqual([
      { id: 'r1', days: [5, 6], from: '18:00', to: '23:00', min: 4 },
      { days: [1, 2, 3, 4, 5, 6, 7], min: 1 },
    ]);
    expect((await api('GET', `${restaurant(venue.venueId)}/roles`, { token: venue.ownerToken })).body.roles.find((r: any) => r.id === waiter.id).min_staffing).toHaveLength(2);
  });
});

describe('shift series (№32)', () => {
  it('makes 2/2 shifts for two teams, changes the hours from a day, deletes the rest', async () => {
    const venue = await publishedVenue();
    const invite = async (prefix: string) =>
      (await api('POST', `${restaurant(venue.venueId)}/staff/invite`, { token: venue.ownerToken, body: { email: (await newGuest(prefix)).email } })).body.staff;
    const a = await invite('series-a');
    const b = await invite('series-b');
    const start = chisinauDate(1);
    const end = chisinauDate(8);
    const base = { kind: 'cycle', on_days: 2, off_days: 2, start_date: start, end_date: end, start_time: '09:00', end_time: '21:00' };
    const post = (body: unknown) => api('POST', `${restaurant(venue.venueId)}/shift-patterns`, { token: venue.ownerToken, body });
    expect((await post({ ...base, on_days: 0, staff: [{ staff_id: a.id }] })).body.error).toBe('invalid_cycle');
    expect((await post({ ...base, staff: [{ staff_id: a.id, phase: 4 }] })).body.error).toBe('invalid_phase');
    expect((await post({ ...base, end_date: chisinauDate(120), staff: [{ staff_id: a.id }] })).body.error).toBe('invalid_range');
    expect((await post({ ...base, staff: [{ staff_id: 'nobody' }] })).body.error).toBe('unknown_staff');

    const made = await post({ ...base, staff: [{ staff_id: a.id, phase: 0 }, { staff_id: b.id, phase: 2 }] });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const pattern = made.body.pattern;
    expect(pattern).toMatchObject({ kind: 'cycle', on_days: 2, off_days: 2, staff: [{ staff_id: a.id, phase: 0 }, { staff_id: b.id, phase: 2 }] });
    // 8 days: each person works 4 of them, every day exactly one of the two.
    expect(made.body.created_count).toBe(8);
    const days = (who: string, list: any[]) => list.filter((s) => s.staff_id === who).map((s) => s.date);
    expect(days(a.id, made.body.shifts)).toEqual([chisinauDate(1), chisinauDate(2), chisinauDate(5), chisinauDate(6)]);
    expect(days(b.id, made.body.shifts)).toEqual([chisinauDate(3), chisinauDate(4), chisinauDate(7), chisinauDate(8)]);
    expect(made.body.shifts.every((s: any) => s.pattern_id === pattern.id)).toBe(true);
    expect((await api('GET', `${restaurant(venue.venueId)}/shift-patterns`, { token: venue.ownerToken })).body.patterns.map((p: any) => p.id)).toEqual([pattern.id]);

    // A's first shift is confirmed; a change from day 5 keeps it and replaces the later ones.
    const firstA = made.body.shifts.find((s: any) => s.staff_id === a.id);
    await api('PATCH', `${restaurant(venue.venueId)}/shifts/${firstA.id}`, { token: venue.ownerToken, body: { note: 'confirmed by phone' } });
    const changed = await api('PATCH', `${restaurant(venue.venueId)}/shift-patterns/${pattern.id}`, { token: venue.ownerToken, body: { from_date: chisinauDate(5), start_time: '10:00' } });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(changed.body).toMatchObject({ kept_count: 0, deleted_count: 4, created_count: 4 });
    const all = (await api('GET', `${restaurant(venue.venueId)}/shifts`, { token: venue.ownerToken })).body.shifts.filter((s: any) => s.pattern_id === pattern.id);
    expect(all.filter((s: any) => s.start_time === '09:00').map((s: any) => s.date).sort()).toEqual([1, 2, 3, 4].map(chisinauDate).sort());
    expect(all.filter((s: any) => s.start_time === '10:00')).toHaveLength(4);
    expect(all.find((s: any) => s.id === firstA.id)).toBeTruthy();

    // An end moved later adds days, the rest stays as it was.
    const longer = await api('PATCH', `${restaurant(venue.venueId)}/shift-patterns/${pattern.id}`, { token: venue.ownerToken, body: { from_date: chisinauDate(5), end_date: chisinauDate(10) } });
    expect(longer.body).toMatchObject({ kept_count: 4, deleted_count: 0, created_count: 2 });

    const cut = await api('DELETE', `${restaurant(venue.venueId)}/shift-patterns/${pattern.id}`, { token: venue.ownerToken, query: { from: chisinauDate(5) } });
    expect(cut.body).toMatchObject({ ok: true, deleted_count: 6, pattern_deleted: false });
    expect((await api('GET', `${restaurant(venue.venueId)}/shift-patterns`, { token: venue.ownerToken })).body.patterns[0].end_date).toBe(chisinauDate(4));
    const gone = await api('DELETE', `${restaurant(venue.venueId)}/shift-patterns/${pattern.id}`, { token: venue.ownerToken, query: { from: start } });
    expect(gone.body).toMatchObject({ deleted_count: 4, pattern_deleted: true });
    expect((await api('GET', `${restaurant(venue.venueId)}/shift-patterns`, { token: venue.ownerToken })).body.patterns).toEqual([]);

    const weekly = await post({ kind: 'weekdays', weekdays: [1, 2, 3, 4, 5, 6, 7], start_date: start, end_date: chisinauDate(3), start_time: '18:00', end_time: '02:00', staff: [{ staff_id: a.id }] });
    expect(weekly.body.created_count).toBe(3);
  });
});

describe('files of a deleted application (№51)', () => {
  it('deleting the application removes its photos from storage', async () => {
    const { owner, appId } = await draft();
    const url = await addPhoto(owner.token, appId);
    expect((await fetch(new URL(url, process.env.CONTRACT_BASE_URL ?? 'http://127.0.0.1:18090'))).status).toBe(200);
    expect((await api('DELETE', application(appId), { token: owner.token })).status).toBe(200);
    expect((await fetch(new URL(url, process.env.CONTRACT_BASE_URL ?? 'http://127.0.0.1:18090'))).status).toBe(404);
  });

  it('the clean-up keeps the cover and both dish photos; deleting the application removes the dish photos', async () => {
    const base = process.env.CONTRACT_BASE_URL ?? 'http://127.0.0.1:18090';
    const status = async (url: string) => (await fetch(new URL(url, base))).status;
    const { owner, appId } = await draft();
    await addPhoto(owner.token, appId);
    const cover = await addPhoto(owner.token, appId);
    expect((await api('PATCH', `${application(appId)}/cover`, { token: owner.token, body: { url: cover } })).status).toBe(200);
    const venueId = await publish(owner.token, appId);
    const name = { ru: 'Плацинда', en: 'Placinta', ro: 'Plăcintă' };
    const dish = await api('POST', `${restaurant(venueId)}/menu`, { token: owner.token, body: { category: { ru: 'Блюда', en: 'Dishes', ro: 'Feluri' }, name, price: 45 } });
    expect(dish.status, JSON.stringify(dish.body)).toBe(200);
    const form = new FormData();
    form.append('photo', pngBlob(), 'dish.png');
    const photo = await api('POST', `${restaurant(venueId)}/menu/${dish.body.item.id}/photo`, { token: owner.token, form });
    expect(photo.status, JSON.stringify(photo.body)).toBe(200);
    const { image_url: square, image_wide_url: wide } = photo.body.item;
    expect(square && wide).toBeTruthy();

    const admin = await login(DEMO.admin.email, DEMO.admin.password);
    // min_age_hours=0: files nothing references go however new they are; the ones in use must stay.
    const listed = await api('POST', '/api/v1/admin/maintenance/orphan-media', { token: admin, query: { min_age_hours: 0 } });
    expect(listed.status, JSON.stringify(listed.body)).toBe(200);
    const keys = listed.body.files.map((f: any) => f.key as string);
    for (const url of [cover, square, wide]) expect(keys.some((k: string) => url.endsWith(k)), url).toBe(false);
    const cleaned = await api('POST', '/api/v1/admin/maintenance/orphan-media', { token: admin, query: { dry_run: 'false', min_age_hours: 0 } });
    expect(cleaned.body.dry_run).toBe(false);
    for (const url of [cover, square, wide]) expect(await status(url), url).toBe(200);
    expect((await api('POST', '/api/v1/admin/maintenance/orphan-media', { token: admin, query: { min_age_hours: 721 } })).status).toBe(400);

    expect((await api('DELETE', application(appId), { token: owner.token })).status).toBe(200);
    for (const url of [cover, square, wide]) expect(await status(url), url).toBe(404);
  });

  it('the clean-up lists files nothing uses (admin only)', async () => {
    expect((await api('POST', '/api/v1/admin/maintenance/orphan-media', { token: (await newOwner()).token })).status).toBe(403);
    const admin = await login(DEMO.admin.email, DEMO.admin.password);
    const dry = await api('POST', '/api/v1/admin/maintenance/orphan-media', { token: admin });
    expect(dry.status).toBe(200);
    expect(dry.body).toMatchObject({ dry_run: true, deleted: 0 });
    expect(Array.isArray(dry.body.files)).toBe(true);
  });
});
