import { api, newGuest, pngBlob, publishedVenue } from './client.js';

// BACKEND_TASKS №24 (languages), №26 (photos), №46 (order), №47 (partial edit, batch, categories), №48 (stop list).

let venue: Awaited<ReturnType<typeof publishedVenue>>;
const vpath = (p = '') => `/api/v1/restaurant/venues/${venue.venueId}${p}`;
const t = (ru: string, en = '', ro = '') => ({ ru, en, ro });

async function dish(name: string, category = t('Супы', 'Soups', 'Supe'), extra: Record<string, unknown> = {}) {
  const res = await api('POST', vpath('/menu'), { token: venue.ownerToken, body: { category, name: t(name, `${name} EN`, `${name} RO`), price: 50, ...extra } });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.item;
}
const ownerMenu = async () => (await api('GET', vpath('/menu'), { token: venue.ownerToken })).body.menu as any[];
const publicMenu = async (query: Record<string, string> = {}, headers: Record<string, string> = {}) => api('GET', `/api/v1/venues/${venue.venueId}/menu`, { query, headers });

beforeAll(async () => {
  venue = await publishedVenue();
});

describe('menu: partial edit and versions (№47, №24)', () => {
  it('PATCH changes only the fields and languages sent', async () => {
    const item = await dish('Зама', undefined, { allergens: ['eggs'], weight_g: 300, requires_age_18: true, description: t('Куриный суп', 'Chicken soup', 'Supă de pui') });
    const res = await api('PATCH', vpath(`/menu/${item.id}`), { token: venue.ownerToken, body: { price: 65, name: { en: 'Zeama' } } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.item).toMatchObject({
      price: 65,
      name: t('Зама', 'Zeama', 'Зама RO'),
      description: t('Куриный суп', 'Chicken soup', 'Supă de pui'),
      allergens: ['eggs'],
      weight_g: 300,
      requires_age_18: true,
      stopped: false,
      version: item.version + 1,
    });
    // A non-alcoholic 18+ dish stays 18+ when only contains_alcohol is sent.
    const adult = await api('PATCH', vpath(`/menu/${item.id}`), { token: venue.ownerToken, body: { contains_alcohol: false } });
    expect(adult.body.item.requires_age_18).toBe(true);
    // null clears what can be cleared.
    const cleared = await api('PATCH', vpath(`/menu/${item.id}`), { token: venue.ownerToken, body: { allergens: null, weight_g: null } });
    expect(cleared.body.item.allergens).toBeUndefined();
    expect(cleared.body.item.weight_g).toBeUndefined();
  });

  it('a stale version gets 409 with the current dish (If-Match or body.version)', async () => {
    const item = await dish('Сарма');
    await api('PATCH', vpath(`/menu/${item.id}`), { token: venue.ownerToken, body: { price: 70, version: item.version } });
    const stale = await api('PATCH', vpath(`/menu/${item.id}`), { token: venue.ownerToken, body: { price: 80 }, headers: { 'If-Match': `"${item.version}"` } });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toBe('menu_item_conflict');
    expect(stale.body.item).toMatchObject({ id: item.id, price: 70, version: item.version + 1 });
  });

  it('validates price, portion, allergens, lengths and photo links', async () => {
    const item = await dish('Плацинда');
    const bad = async (body: Record<string, unknown>) => (await api('PATCH', vpath(`/menu/${item.id}`), { token: venue.ownerToken, body })).body.error;
    expect(await bad({ price: 0 })).toBe('invalid_price');
    expect(await bad({ weight_g: 20_000 })).toBe('invalid_portion');
    expect(await bad({ allergens: ['bacon'] })).toBe('invalid_allergen');
    expect(await bad({ name: { ru: 'x'.repeat(200) } })).toBe('name_too_long');
    expect(await bad({ image_url: 'http://example.com/a.jpg' })).toBe('invalid_image_url');
    expect(await bad({ name: { ru: '', en: '', ro: '' } })).toBe('name_required');
    const noCategory = await api('POST', vpath('/menu'), { token: venue.ownerToken, body: { name: t('Без категории'), price: 10 } });
    expect(noCategory.body.error).toBe('category_required');
  });

  it('keeps empty languages empty for the owner and falls back for guests (?lang / Accept-Language)', async () => {
    const res = await api('POST', vpath('/menu'), { token: venue.ownerToken, body: { category: t('Десерты', 'Desserts'), name: t('Вертута'), price: 40 } });
    const item = res.body.item;
    expect(item.name).toEqual(t('Вертута'));
    expect(item.missing_translations).toEqual(['en', 'ro']);
    const en = await publicMenu({ lang: 'en' });
    expect(en.body.lang).toBe('en');
    const pub = en.body.menu.find((m: any) => m.id === item.id);
    expect(pub.name).toEqual(t('Вертута', 'Вертута', 'Вертута'));
    expect(pub.display).toMatchObject({ lang: 'ru', name: 'Вертута', category: 'Desserts' });
    const ro = await publicMenu({}, { 'Accept-Language': 'ro-MD,ro;q=0.9,en;q=0.8' });
    expect(ro.body.lang).toBe('ro');
    expect(ro.headers.get('content-language')).toBe('ro');
  });
});

describe('menu: order (№46)', () => {
  it('new dishes go to the end of their category and PUT /menu/order reorders categories and dishes', async () => {
    const [a, b] = [await dish('Салат 1', t('Салаты')), await dish('Салат 2', t('Салаты'))];
    const c = await dish('Суп 3');
    const before = (await ownerMenu()).map((m) => m.id);
    expect(before.indexOf(c.id)).toBeLessThan(before.indexOf(a.id));
    const res = await api('PUT', vpath('/menu/order'), { token: venue.ownerToken, body: { categories: [{ key: 'Салаты', item_ids: [b.id, a.id, c.id] }] } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const ids = res.body.menu.map((m: any) => m.id);
    expect(ids.slice(0, 3)).toEqual([b.id, a.id, c.id]);
    expect(res.body.menu[2].category.ru).toBe('Салаты');
    // Guests see the same order.
    const pub = (await publicMenu()).body.menu.map((m: any) => m.id).filter((id: string) => ids.includes(id));
    expect(pub).toEqual(ids.filter((id: string) => pub.includes(id)));
    expect((await api('PUT', vpath('/menu/order'), { token: venue.ownerToken, body: { categories: [{ key: 'Нет такой', item_ids: [] }] } })).body.error).toBe('category_not_found');
  });
});

describe('menu: batch and categories (№47)', () => {
  it('POST /menu/bulk stops, moves and deletes in one request with a result per dish', async () => {
    const x = await dish('Бульон', t('Горячее'));
    const y = await dish('Гуляш', t('Горячее'));
    const stop = await api('POST', vpath('/menu/bulk'), { token: venue.ownerToken, body: { action: 'stop', item_ids: [x.id, y.id, 'nope'] } });
    expect(stop.status, JSON.stringify(stop.body)).toBe(200);
    expect(stop.body.results).toEqual([
      { id: x.id, ok: true, changed: true },
      { id: y.id, ok: true, changed: true },
      { id: 'nope', ok: false, error: 'not_found' },
    ]);
    const move = await api('POST', vpath('/menu/bulk'), { token: venue.ownerToken, body: { action: 'move', item_ids: [x.id], category: { ru: 'Новое', en: 'New' } } });
    expect(move.body.menu.find((m: any) => m.id === x.id).category).toEqual(t('Новое', 'New'));
    const del = await api('POST', vpath('/menu/bulk'), { token: venue.ownerToken, body: { action: 'delete', item_ids: [x.id, y.id] } });
    expect(del.body.menu.map((m: any) => m.id)).not.toContain(x.id);
  });

  it('renames a category on every dish and deletes it with or without its dishes', async () => {
    const p = await dish('Пиво', t('Напитки'));
    const q = await dish('Квас', t('Напитки'));
    const renamed = await api('PATCH', vpath('/menu/categories'), { token: venue.ownerToken, body: { key: 'Напитки', name: { en: 'Drinks', ro: 'Băuturi' } } });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    for (const id of [p.id, q.id]) expect(renamed.body.menu.find((m: any) => m.id === id).category).toEqual(t('Напитки', 'Drinks', 'Băuturi'));
    const taken = await api('PATCH', vpath('/menu/categories'), { token: venue.ownerToken, body: { key: 'Напитки', name: { ru: 'Салаты' } } });
    expect(taken.status).toBe(409);
    const moved = await api('DELETE', vpath('/menu/categories'), { token: venue.ownerToken, query: { key: 'Напитки', move_to: 'Салаты' } });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body.menu.find((m: any) => m.id === p.id).category.ru).toBe('Салаты');
    await dish('Морс', t('Компоты'));
    const gone = await api('DELETE', vpath('/menu/categories'), { token: venue.ownerToken, query: { key: 'Компоты' } });
    expect(gone.body.menu.some((m: any) => m.category.ru === 'Компоты')).toBe(false);
  });
});

describe('menu: stop list (№48)', () => {
  it('stops until the next opening, keeps who and when, and journals it', async () => {
    const item = await dish('Мамалыга');
    const res = await api('POST', vpath(`/menu/${item.id}/stop`), { token: venue.ownerToken, body: { stopped: true, until: 'end_of_day' } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.item.stopped).toBe(true);
    expect(new Date(res.body.item.stopped_until).getTime()).toBeGreaterThan(Date.now());
    expect(res.body.item.stopped_by.name).toBeTruthy();
    expect(res.body.item.stopped_at).toBeTruthy();
    const stopList = await api('GET', vpath('/menu'), { token: venue.ownerToken, query: { stopped: 'true' } });
    expect(stopList.body.menu.map((m: any) => m.id)).toContain(item.id);
    expect((await publicMenu()).body.menu.map((m: any) => m.id)).not.toContain(item.id);
    const journal = await api('GET', '/api/v1/restaurant/activity', { token: venue.ownerToken, query: { venue_id: venue.venueId, target_id: item.id } });
    expect(journal.body.activity.map((a: any) => a.action)).toContain('MENU_ITEM_STOPPED');
    const resumed = await api('POST', vpath(`/menu/${item.id}/stop`), { token: venue.ownerToken, body: { stopped: false } });
    expect(resumed.body.item.stopped).toBe(false);
    expect(resumed.body.item.stopped_until).toBeUndefined();
    expect((await api('POST', vpath(`/menu/${item.id}/stop`), { token: venue.ownerToken, body: { until: 'yesterday' } })).body.error).toBe('invalid_until');
  });

  it('a cook (venue.menu_stop) stops in bulk but may not move or delete', async () => {
    const guest = await newGuest('menu-cook');
    expect((await api('POST', vpath('/staff/invite'), { token: venue.ownerToken, body: { email: guest.email, role: 'cook' } })).status).toBe(201);
    const item = await dish('Голубцы');
    const stop = await api('POST', vpath('/menu/bulk'), { token: guest.token, body: { action: 'stop', item_ids: [item.id], until: new Date(Date.now() + 3600_000).toISOString() } });
    expect(stop.status, JSON.stringify(stop.body)).toBe(200);
    expect(stop.body.can_edit).toBe(false);
    expect((await api('POST', vpath('/menu/bulk'), { token: guest.token, body: { action: 'delete', item_ids: [item.id] } })).body.error).toBe('permission_required');
    expect((await api('PUT', vpath('/menu/order'), { token: guest.token, body: { categories: [{ key: 'Супы', item_ids: [] }] } })).body.error).toBe('permission_required');
  });
});

describe('menu: photos (№26)', () => {
  it('uploads a photo as square and wide JPEGs, and deletes it', async () => {
    const item = await dish('Голубцы с фото');
    const form = new FormData();
    form.append('photo', pngBlob(64, 48), 'dish.png');
    const res = await api('POST', vpath(`/menu/${item.id}/photo`), { token: venue.ownerToken, form });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.item.image_url).toMatch(/-sq\.jpg$/);
    expect(res.body.item.image_wide_url).toMatch(/-wide\.jpg$/);
    const svg = new FormData();
    svg.append('photo', new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>'], { type: 'image/svg+xml' }), 'x.svg');
    expect((await api('POST', vpath(`/menu/${item.id}/photo`), { token: venue.ownerToken, form: svg })).status).toBe(415);
    const removed = await api('DELETE', vpath(`/menu/${item.id}/photo`), { token: venue.ownerToken });
    expect(removed.body.item.image_url).toBeUndefined();
    expect(removed.body.item.image_wide_url).toBeUndefined();
  });
});
