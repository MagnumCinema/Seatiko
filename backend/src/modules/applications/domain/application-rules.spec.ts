import { applicationComplete, applyPatch, canReview, photoChangeProblem, type Profile, validChangeRequest, validPatch, validWebsite, venueChanges } from './application-rules.js';

const t = (s: string) => ({ ru: s, en: s, ro: s });
const empty: Profile = {
  name: t(''), description: t(''), address: t(''), cuisine: [], venueType: '', phone: '', email: '', website: '', cityId: 'city-balti',
  lat: 0, lng: 0, priceLevel: 0, averageCheck: 0, hoursText: '', photoUrls: [],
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
});
