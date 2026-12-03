import { applicationComplete, applyPatch, canReview, coverOf, photoChangeProblem, type Profile, telegramLogin, validChangeRequest, validPatch, validPhotoOrder, validWebsite, venueChanges } from './application-rules.js';

const t = (s: string) => ({ ru: s, en: s, ro: s });
const empty: Profile = {
  name: t(''), description: t(''), address: t(''), cuisine: [], venueType: '', phone: '', email: '', website: '', cityId: 'city-balti',
  lat: 0, lng: 0, priceLevel: 0, averageCheck: 0, hoursText: '', photoUrls: [], openingHours: null, eventPhone: '', eventTelegram: '',
};

describe('application rules', () => {
  it('lists changed fields with stable keys', () => {
    const { next, changed } = applyPatch(empty, { name: t('Oliva'), phone: '+373', hours_text: 'Пн–Вс 10:00–22:00', lat: 47.76 });
    expect(changed).toEqual(['name', 'phone', 'latitude', 'hours']);
    expect(next.name.ro).toBe('Oliva');
    expect(applyPatch(next, { name: t('Oliva') }).changed).toEqual([]);
  });

  it('keeps "was → became" for the journal, with the map point as one change (№34)', () => {
    const cur = { ...empty, phone: '+373 1', lat: 47.7, lng: 27.9, hoursText: '10–22' };
    const { changes } = applyPatch(cur, { phone: '+373 2', lat: 47.76, hours_text: '10–23', name: t('Oliva') });
    expect(changes).toEqual([
      { field: 'name', before: t(''), after: t('Oliva') },
      { field: 'phone', before: '+373 1', after: '+373 2' },
      { field: 'location', before: { lat: 47.7, lng: 27.9 }, after: { lat: 47.76, lng: 27.9 } },
      { field: 'hours', before: '10–22', after: '10–23' },
    ]);
    expect(applyPatch(cur, { phone: '+373 1' }).changes).toEqual([]);
  });

  it('applies the photos of a change request, one journal change per photo (№49)', () => {
    const cur = { ...empty, photoUrls: ['a', 'b', 'c'] };
    const { next, changed, changes } = applyPatch(cur, { remove_photos: ['b'], add_photos: ['n1', 'n2'] });
    expect(next.photoUrls).toEqual(['a', 'c', 'n1', 'n2']);
    expect(changed).toEqual(['photos']);
    expect(changes).toEqual([
      { field: 'photos', before: 'b', after: null },
      { field: 'photos', before: null, after: 'n1' },
      { field: 'photos', before: null, after: 'n2' },
    ]);
    // Taking down a photo the venue no longer has changes nothing.
    expect(applyPatch(cur, { remove_photos: ['x'] }).changed).toEqual([]);
  });

  it('checks request photos: own uploads only, 1–8 photos in the end', () => {
    const upload = (url: string) => url.startsWith('up/');
    const current = ['a', 'b'];
    expect(photoChangeProblem({}, current, upload)).toBeNull();
    expect(photoChangeProblem({ add_photos: ['up/1'], remove_photos: ['a'] }, current, upload)).toBeNull();
    expect(photoChangeProblem({ add_photos: ['https://elsewhere/x.jpg'] }, current, upload)).toBe('invalid_photos');
    expect(photoChangeProblem({ remove_photos: ['zzz'] }, current, upload)).toBe('invalid_photos');
    expect(photoChangeProblem({ add_photos: ['up/1', 'up/1'] }, current, upload)).toBe('invalid_photos');
    expect(photoChangeProblem({ remove_photos: ['a', 'b'] }, current, upload)).toBe('photo_required');
    expect(photoChangeProblem({ add_photos: ['up/1', 'up/2', 'up/3', 'up/4', 'up/5', 'up/6', 'up/7'] }, current, upload)).toBe('max_photos');
  });

  it('rejects bad email, website, city, coordinates and price', () => {
    const known = (id: string) => id === 'city-chisinau';
    expect(validPatch({ email: 'nope' }, empty, known)).toBe(false);
    expect(validPatch({ website: 'ftp://x' }, empty, known)).toBe(false);
    expect(validPatch({ city_id: 'city-paris' }, empty, known)).toBe(false);
    expect(validPatch({ city_id: 'city-chisinau', lat: 47, price_level: 2 }, empty, known)).toBe(true);
    expect(validPatch({ price_level: 4 }, empty, known)).toBe(false);
    expect(validWebsite('https://oliva.md')).toBe(true);
  });

  it('accepts known venue types only and records a type change', () => {
    const known = () => true;
    expect(validPatch({ venue_type: 'cafe' }, empty, known)).toBe(true);
    expect(validPatch({ venue_type: '' }, empty, known)).toBe(true);
    expect(validPatch({ venue_type: 'casino' }, empty, known)).toBe(false);
    const { next, changed } = applyPatch(empty, { venue_type: 'wine_bar' });
    expect(changed).toEqual(['venue_type']);
    expect(next.venueType).toBe('wine_bar');
  });

  it('needs a full profile, a photo and a point in Moldova to submit', () => {
    const full: Profile = {
      ...empty, name: t('Oliva'), description: t('Italian'), address: t('Independentei 15A'), cuisine: ['italian'],
      phone: '+37323122111', email: 'hi@oliva.md', hoursText: 'Пн–Вс 10:00–22:00', lat: 47.76, lng: 27.93, photoUrls: ['/media/a.jpg'],
    };
    expect(applicationComplete(full)).toBe(true);
    expect(applicationComplete({ ...full, photoUrls: [] })).toBe(false);
    expect(applicationComplete({ ...full, lat: 52.5, lng: 13.4 })).toBe(false);
  });

  it('reviews only submitted applications that are not published yet', () => {
    for (const status of ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED']) expect(canReview(status), status).toBe(true);
    for (const status of ['DRAFT', 'REJECTED', 'PUBLISHED']) expect(canReview(status), status).toBe(false);
  });

  it('checks change requests like edits and keeps name, address and phone filled', () => {
    const known = (id: string) => id === 'city-balti';
    expect(validChangeRequest({ hours_text: 'Пн–Вс 11:00–23:00' }, empty, known)).toBe(true);
    expect(validChangeRequest({ website: 'javascript:alert(1)' }, empty, known)).toBe(false);
    expect(validChangeRequest({ price_level: 99 }, empty, known)).toBe(false);
    expect(validChangeRequest({ city_id: 'city-nowhere' }, empty, known)).toBe(false);
    expect(validChangeRequest({ name: t('') }, empty, known)).toBe(false);
    expect(validChangeRequest({ address: t(' ') }, empty, known)).toBe(false);
    expect(validChangeRequest({ phone: '' }, empty, known)).toBe(false);
  });

  it('gives the live venue only the fields a change request changed', () => {
    const { next, changed } = applyPatch({ ...empty, phone: '+373 1' }, { hours_text: 'Пн–Вс 11:00–23:00', email: 'new@oliva.md', lat: 47.7 });
    expect(venueChanges(next, changed)).toEqual({ hoursText: 'Пн–Вс 11:00–23:00', lat: 47.7 });
  });

  it('cover and photo order (№25)', () => {
    expect(coverOf({ coverUrl: '', photoUrls: ['a', 'b'] })).toBe('a');
    expect(coverOf({ coverUrl: 'b', photoUrls: ['a', 'b'] })).toBe('b');
    expect(coverOf({ coverUrl: 'gone', photoUrls: ['a'] })).toBe('a');
    expect(coverOf({ coverUrl: '', photoUrls: [] })).toBe('');
    expect(validPhotoOrder(['a', 'b', 'c'], ['c', 'a', 'b'])).toBe(true);
    expect(validPhotoOrder(['a', 'b', 'c'], ['c', 'a'])).toBe(false);
    expect(validPhotoOrder(['a', 'b'], ['a', 'a'])).toBe(false);
    expect(validPhotoOrder(['a', 'b'], ['a', 'x'])).toBe(false);
  });

  it('banquet contacts (№62)', () => {
    const city = () => true;
    expect(telegramLogin(' @seatiko_bar ')).toBe('seatiko_bar');
    expect(telegramLogin('https://t.me/seatiko_bar')).toBe('seatiko_bar');
    expect(validPatch({ event_telegram: '@seatiko_bar', event_phone: '+373 (69) 12-34-56' }, empty, city)).toBe(true);
    expect(validPatch({ event_telegram: 'ab' }, empty, city)).toBe(false);
    expect(validPatch({ event_phone: '12' }, empty, city)).toBe(false);
    expect(validPatch({ event_phone: '' }, empty, city)).toBe(true);
    const { next, changes } = applyPatch(empty, { event_telegram: '@seatiko_bar', event_phone: ' +37369123456 ' });
    expect(next).toMatchObject({ eventTelegram: 'seatiko_bar', eventPhone: '+37369123456' });
    expect(changes.map((c) => c.field)).toEqual(['event_phone', 'event_telegram']);
    expect(venueChanges(next, ['event_phone', 'event_telegram'])).toEqual({ eventPhone: '+37369123456', eventTelegram: 'seatiko_bar' });
  });

  it('structured hours write hours_text; a new free-text line drops them (№32)', () => {
    const week = [null, ...Array(6).fill({ open: '10:00', close: '22:00' })];
    expect(validPatch({ opening_hours: { week: Array(7).fill(null), exceptions: [] } }, empty, () => true)).toBe(false);
    const { next, changed } = applyPatch(empty, { opening_hours: { week, exceptions: [] }, hours_text: 'ignored' });
    expect(next.hoursText).toBe('Пн выходной, Вт–Вс 10:00–22:00');
    expect(changed).toEqual(['opening_hours', 'hours']);
    expect(venueChanges(next, changed)).toMatchObject({ hoursText: next.hoursText, openingHours: next.openingHours });
    const text = applyPatch(next, { hours_text: 'Пн–Вс 09:00–21:00' });
    expect(text.next).toMatchObject({ openingHours: null, hoursText: 'Пн–Вс 09:00–21:00' });
    expect(applyPatch(next, { hours_text: next.hoursText }).changed).toEqual([]);
  });
});
