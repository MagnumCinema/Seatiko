import { countFilters, matches, type FilterablePlace, type Prefs } from './prefs.js';

const place = (over: Partial<FilterablePlace> & { id?: string } = {}): FilterablePlace => ({
  name: { ru: 'Кафе', en: 'Cafe', ro: 'Cafe' },
  lat: 47.76,
  lng: 27.93,
  in_database: true,
  open_now: true,
  free_tables: 2,
  cuisine: ['italian'],
  price_level: 2,
  venue_type: 'cafe',
  features: ['terrace'],
  ...over,
});

describe('discover hard filters for type and occasion', () => {
  it('type and occasion actually filter the matched count', () => {
    const places = [place(), place({ name: { ru: 'Стейк', en: 'Steak', ro: 'Steak' }, venue_type: 'restaurant', price_level: 3, features: [] })];
    const prefs: Prefs = { cuisine: [], restaurant_type: ['cafe'], occasion: ['solo'], practical: [], budget: undefined };
    expect(places.filter((p) => matches(p, prefs))).toHaveLength(1);
    expect(countFilters(places, prefs)).toEqual({ total: 2, matched: 1 });
  });

  it('relax suggests dropping type when nothing matches', () => {
    const places = [place({ venue_type: 'restaurant', price_level: 3 })];
    const prefs: Prefs = { cuisine: [], restaurant_type: ['bakery'], occasion: [], practical: [] };
    expect(countFilters(places, prefs)).toEqual({ total: 1, matched: 0, relax: { filter: 'type', matched: 1 } });
  });
});
