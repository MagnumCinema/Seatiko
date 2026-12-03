import { matchesCatalog, pageCatalog, sortCatalog, type CatalogVenue } from './catalog-query.js';

const venue = (id: string, over: Partial<CatalogVenue> = {}): CatalogVenue => ({
  id,
  cityId: 'city-balti',
  name: { ru: id, en: id, ro: id },
  description: { ru: '', en: '', ro: '' },
  cuisine: ['moldovan'],
  rating: 4.5,
  reviewCount: 10,
  priceLevel: 2,
  address: { ru: 'Str', en: 'Str', ro: 'Str' },
  lat: 47.76,
  lng: 27.93,
  averageCheck: 300,
  openNow: true,
  freeTables: 2,
  tableCount: 5,
  bookingPaused: false,
  hoursText: 'Пн–Вс 10:00–22:00',
  imageUrl: '',
  photoUrls: [],
  ...over,
});

describe('catalog query (BACKEND_TASKS №73)', () => {
  it('filters by cuisine group, free tables and rating', () => {
    const list = [venue('a', { cuisine: ['pizza'], freeTables: 0, rating: 4.9 }), venue('b', { cuisine: ['moldovan'], freeTables: 3, rating: 4.2 })];
    expect(list.filter((v) => matchesCatalog(v, { sort: 'recommended', limit: 8, cuisine: ['pizza'] })).map((v) => v.id)).toEqual(['a']);
    expect(list.filter((v) => matchesCatalog(v, { sort: 'recommended', limit: 8, free: true })).map((v) => v.id)).toEqual(['b']);
    expect(list.filter((v) => matchesCatalog(v, { sort: 'recommended', limit: 8, minRating: 4.8 })).map((v) => v.id)).toEqual(['a']);
  });

  it('sorts recommended and pages with a cursor', () => {
    const sorted = sortCatalog([venue('a', { rating: 4 }), venue('b', { rating: 5, freeTables: 1 }), venue('c', { rating: 4.5 })], 'recommended');
    expect(sorted.map((v) => v.id)).toEqual(['b', 'c', 'a']);
    const page1 = pageCatalog(sorted, undefined, 2);
    expect(page1.page.map((v) => v.id)).toEqual(['b', 'c']);
    expect(page1.nextCursor).toBe('c');
    const page2 = pageCatalog(sorted, 'c', 2);
    expect(page2.page.map((v) => v.id)).toEqual(['a']);
    expect(page2.nextCursor).toBeUndefined();
  });
});
