import type { GoogleMapsConfig } from '../../integrations/google/google-maps.config.js';
import type { CatalogService } from '../catalog/catalog.service.js';
import type { OpenPlaceRecord } from '../open-places/open-places.repository.js';
import type { OpenPlacesService } from '../open-places/open-places.service.js';
import { MapService } from './map.service.js';

const chisinau = {
  id: 'city-chisinau',
  slug: 'chisinau',
  name: { ru: 'Кишинёв', en: 'Chișinău', ro: 'Chișinău' },
  available: false,
  country: 'MD',
  center: { lat: 47.02, lng: 28.87 },
  bounds: { south: 46.92, west: 28.72, north: 47.12, east: 29.02 },
};

const openRow = {
  id: 'op-1',
  name: { ru: 'Cafe', en: 'Cafe', ro: 'Cafe' },
  lat: 47.01,
  lng: 28.85,
  address: { ru: '', en: '', ro: '' },
  category: 'cafe',
  cuisine: [] as string[],
  openingHours: '',
  phone: '',
  website: '',
  features: [] as string[],
  osmId: 'n1',
  overtureId: null,
  sources: ['osm'],
  confidence: 1,
  venueId: null,
  seenAt: '2026-12-04T00:00:00.000Z',
  updatedAt: '2026-12-04T00:00:00.000Z',
} as unknown as OpenPlaceRecord;

describe('MapService open places vs available', () => {
  it('returns open-data places for a city with available=false', async () => {
    const catalog = {
      listCities: vi.fn(async () => [chisinau]),
      venueRecords: vi.fn(async () => []),
      bookableVenueIds: vi.fn(async () => new Set<string>()),
    };
    const openPlaces = {
      listInBounds: vi.fn(async () => [openRow]),
      lastUpdated: vi.fn(async () => '2026-12-04T00:00:00.000Z'),
    };
    const google = { current: () => ({ browserKey: '', mapId: '' }) };
    const map = new MapService(
      catalog as unknown as CatalogService,
      openPlaces as unknown as OpenPlacesService,
      google as unknown as GoogleMapsConfig,
    );

    const out = await map.places({ city_id: 'city-chisinau', lang: 'ru' });
    expect(chisinau.available).toBe(false);
    expect(openPlaces.listInBounds).toHaveBeenCalledWith(chisinau.bounds);
    expect(out.places).toHaveLength(1);
    expect(out.places[0]).toMatchObject({ id: 'op-1', in_database: false, bookable: false });
    expect(out.source.open_data_count).toBe(1);
  });
});
