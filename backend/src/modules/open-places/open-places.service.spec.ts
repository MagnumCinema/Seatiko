import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema.js';
import type { Clock } from '../../core/time/time.js';
import type { CityRecord } from '../catalog/catalog.repository.js';
import type { CatalogService } from '../catalog/catalog.service.js';
import type { SourcePlace } from './domain/merge.js';
import type { OsmPlacesSource, OverturePlacesSource } from './open-places.ports.js';
import type { OpenPlacesRepository } from './open-places.repository.js';
import {
  configuredCitySlugs,
  isAllCitiesConfig,
  OpenPlacesService,
  selectImportCities,
} from './open-places.service.js';

const balti: CityRecord = {
  id: 'city-balti',
  slug: 'balti',
  name: { ru: 'Бельцы', en: 'Bălți', ro: 'Bălți' },
  available: true,
  country: 'MD',
  center: { lat: 47.76, lng: 27.93 },
  bounds: { south: 47.7, west: 27.84, north: 47.82, east: 28.02 },
};

const chisinau: CityRecord = {
  id: 'city-chisinau',
  slug: 'chisinau',
  name: { ru: 'Кишинёв', en: 'Chișinău', ro: 'Chișinău' },
  available: false,
  country: 'MD',
  center: { lat: 47.02, lng: 28.87 },
  bounds: { south: 46.92, west: 28.72, north: 47.12, east: 29.02 },
};

const cahul: CityRecord = {
  id: 'city-cahul',
  slug: 'cahul',
  name: { ru: 'Кагул', en: 'Cahul', ro: 'Cahul' },
  available: false,
  country: 'MD',
  center: { lat: 45.91, lng: 28.2 },
  bounds: { south: 45.86, west: 28.14, north: 45.96, east: 28.26 },
};

function place(id: string, lat: number, lng: number): SourcePlace {
  return {
    source: 'osm',
    sourceId: id,
    name: { ru: id, en: id, ro: id },
    lat,
    lng,
    address: { ru: '', en: '', ro: '' },
    category: 'cafe',
    cuisine: [],
    openingHours: '',
    phone: '',
    website: '',
    features: [],
    confidence: 1,
  };
}

describe('open-places city selection', () => {
  it('treats empty, all and * as every city', () => {
    expect(isAllCitiesConfig('')).toBe(true);
    expect(isAllCitiesConfig('  all ')).toBe(true);
    expect(isAllCitiesConfig('*')).toBe(true);
    expect(isAllCitiesConfig('balti')).toBe(false);
    expect(configuredCitySlugs('balti, chisinau')).toEqual(['balti', 'chisinau']);
  });

  it('imports every MD city by bounds, including available=false', () => {
    const selected = selectImportCities([balti, chisinau, cahul], '');
    expect(selected.map((c) => c.slug)).toEqual(['balti', 'chisinau', 'cahul']);
    expect(selected.every((c) => c.bounds)).toBe(true);
    expect(selected.find((c) => c.slug === 'chisinau')?.available).toBe(false);
  });

  it('honours an explicit OPEN_PLACES_CITIES subset without requiring available', () => {
    const selected = selectImportCities([balti, chisinau, cahul], 'chisinau,cahul');
    expect(selected.map((c) => [c.slug, c.available])).toEqual([
      ['chisinau', false],
      ['cahul', false],
    ]);
  });
});

describe('OpenPlacesService.runImport', () => {
  function setup(opts: {
    cities?: CityRecord[];
    citiesConfig?: string;
    gapMs?: number;
    osm?: (area: { south: number }) => Promise<SourcePlace[]>;
    overture?: (area: { south: number }) => Promise<{ places: SourcePlace[]; release: string }>;
    saveArea?: (...args: unknown[]) => Promise<void>;
  }) {
    const cities = opts.cities ?? [balti, chisinau, cahul];
    const loads: string[] = [];
    const repo = {
      tryStartImport: vi.fn(async () => true),
      finishImport: vi.fn(async () => undefined),
      saveArea: vi.fn(opts.saveArea ?? (async () => undefined)),
      lastSuccessfulImport: vi.fn(async () => undefined),
      listInBounds: vi.fn(async () => []),
      countAll: vi.fn(async () => 0),
    };
    const osm: OsmPlacesSource = {
      load: vi.fn(async (area) => {
        loads.push(`osm:${area.south}`);
        return opts.osm ? opts.osm(area) : [place(`o-${area.south}`, area.south + 0.01, area.west + 0.01)];
      }),
    };
    const overture: OverturePlacesSource = {
      load: vi.fn(async (area) => {
        loads.push(`ovt:${area.south}`);
        return opts.overture
          ? opts.overture(area)
          : { places: [place(`v-${area.south}`, area.south + 0.02, area.west + 0.02)], release: '2026-11-18.0' };
      }),
    };
    const catalog = {
      cityRecords: vi.fn(async () => cities),
      venueRecords: vi.fn(async () => []),
    };
    const config = {
      get: vi.fn((key: keyof Env) => {
        if (key === 'OPEN_PLACES_CITIES') return opts.citiesConfig ?? '';
        if (key === 'OPEN_PLACES_CITY_GAP_MS') return opts.gapMs ?? 0;
        if (key === 'OPEN_PLACES_REFRESH_DAYS') return 7;
        return undefined;
      }),
    };
    const clock: Clock = { now: () => new Date('2026-12-04T12:00:00.000Z') };
    const service = new OpenPlacesService(
      repo as unknown as OpenPlacesRepository,
      osm,
      overture,
      catalog as unknown as CatalogService,
      config as unknown as ConfigService<Env, true>,
      clock,
    );
    return { service, repo, osm, overture, catalog, loads };
  }

  it('loads every city by its own bounds, not only Balti', async () => {
    const { service, repo, loads } = setup({});
    const result = await service.runImport();
    expect(result.status).toBe('done');
    expect(result.places).toBeGreaterThan(0);
    expect(loads.filter((l) => l.startsWith('osm:'))).toHaveLength(3);
    expect(repo.saveArea).toHaveBeenCalledTimes(3);
    expect(repo.saveArea.mock.calls.map((c) => c[0])).toEqual([balti.bounds, chisinau.bounds, cahul.bounds]);
  });

  it('keeps going when one city throws', async () => {
    const { service, repo } = setup({
      osm: async (area) => {
        if (area.south === chisinau.bounds.south) throw new Error('overpass busy');
        return [place('ok', area.south + 0.01, area.west + 0.01)];
      },
      overture: async (area) => {
        if (area.south === chisinau.bounds.south) throw new Error('overture down');
        return { places: [place('ok-v', area.south + 0.02, area.west + 0.02)], release: '2026-11-18.0' };
      },
    });
    const result = await service.runImport();
    expect(result.status).toBe('done');
    expect(result.error).toMatch(/chisinau/);
    expect(repo.saveArea).toHaveBeenCalledTimes(2);
    expect(repo.finishImport).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ status: 'done' }),
    );
  });

  it('isolates a saveArea failure so later cities still import', async () => {
    const { service, repo } = setup({
      saveArea: async (area: { south: number }) => {
        if (area.south === balti.bounds.south) throw new Error('db write failed');
      },
    });
    const result = await service.runImport();
    expect(result.status).toBe('done');
    expect(result.error).toMatch(/balti/);
    expect(repo.saveArea).toHaveBeenCalledTimes(3);
  });
});
