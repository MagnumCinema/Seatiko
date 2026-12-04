import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema.js';
import { OpenPlacesScheduler } from './open-places.scheduler.js';
import type { OpenPlacesService } from './open-places.service.js';

describe('OpenPlacesScheduler', () => {
  it('does not expose an application-bootstrap hook (no heavy import on cold start)', () => {
    expect(OpenPlacesScheduler.prototype).not.toHaveProperty('onApplicationBootstrap');
    const proto = Object.getPrototypeOf(OpenPlacesScheduler.prototype);
    expect(proto?.onApplicationBootstrap).toBeUndefined();
  });

  it('runs the nightly refresh only when OPEN_PLACES_IMPORT is on and data is stale', async () => {
    const places = {
      isStale: vi.fn(async () => true),
      cities: vi.fn(async () => ['balti', 'chisinau']),
      runImport: vi.fn(async () => ({ status: 'done', places: 2, osm: 1, overture: 1 })),
    };
    const config = {
      get: vi.fn((key: keyof Env) => (key === 'OPEN_PLACES_IMPORT' ? true : undefined)),
    };
    const scheduler = new OpenPlacesScheduler(places as unknown as OpenPlacesService, config as unknown as ConfigService<Env, true>);
    await scheduler.nightly();
    expect(places.runImport).toHaveBeenCalledTimes(1);

    places.isStale.mockResolvedValueOnce(false);
    await scheduler.nightly();
    expect(places.runImport).toHaveBeenCalledTimes(1);
  });

  it('skips the cron path when OPEN_PLACES_IMPORT is off (Vercel default)', async () => {
    const places = {
      isStale: vi.fn(async () => true),
      cities: vi.fn(async () => ['balti']),
      runImport: vi.fn(async () => ({ status: 'done', places: 0, osm: 0, overture: 0 })),
    };
    const config = {
      get: vi.fn((key: keyof Env) => (key === 'OPEN_PLACES_IMPORT' ? false : undefined)),
    };
    const scheduler = new OpenPlacesScheduler(places as unknown as OpenPlacesService, config as unknown as ConfigService<Env, true>);
    await scheduler.nightly();
    expect(places.runImport).not.toHaveBeenCalled();
  });
});
