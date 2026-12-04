import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema.js';
import { OpenPlacesScheduler } from './open-places.scheduler.js';
import type { OpenPlacesService } from './open-places.service.js';

describe('OpenPlacesScheduler', () => {
  function setup(importOn: boolean) {
    const places = {
      isStale: vi.fn(async () => true),
      cities: vi.fn(async () => ['balti', 'chisinau']),
      runImport: vi.fn(async () => ({ status: 'done' as const, places: 2, osm: 1, overture: 1 })),
    };
    const config = {
      get: vi.fn((key: keyof Env) => (key === 'OPEN_PLACES_IMPORT' ? importOn : undefined)),
    };
    const scheduler = new OpenPlacesScheduler(places as unknown as OpenPlacesService, config as unknown as ConfigService<Env, true>);
    return { scheduler, places };
  }

  it('starts a background refresh on bootstrap when OPEN_PLACES_IMPORT is on', async () => {
    const { scheduler, places } = setup(true);
    scheduler.onApplicationBootstrap();
    await vi.waitFor(() => expect(places.runImport).toHaveBeenCalledTimes(1));
  });

  it('skips bootstrap and cron when OPEN_PLACES_IMPORT is off (Vercel default)', async () => {
    const { scheduler, places } = setup(false);
    scheduler.onApplicationBootstrap();
    await scheduler.nightly();
    await new Promise((r) => setTimeout(r, 20));
    expect(places.runImport).not.toHaveBeenCalled();
  });

  it('runs the nightly refresh when OPEN_PLACES_IMPORT is on and data is stale', async () => {
    const { scheduler, places } = setup(true);
    await scheduler.nightly();
    expect(places.runImport).toHaveBeenCalledTimes(1);

    places.isStale.mockResolvedValueOnce(false);
    await scheduler.nightly();
    expect(places.runImport).toHaveBeenCalledTimes(1);
  });
});
