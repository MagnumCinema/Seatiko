import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema.js';
import { Clock, dbDate } from '../../core/time/time.js';
import type { CityRecord } from '../catalog/catalog.repository.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { linkVenues, mergePlaces, type SourcePlace } from './domain/merge.js';
import { type ImportArea, OsmPlacesSource, OverturePlacesSource } from './open-places.ports.js';
import { type OpenPlaceRecord, OpenPlacesRepository } from './open-places.repository.js';

export type ImportResult = { status: 'done' | 'failed' | 'skipped'; places: number; osm: number; overture: number; release?: string; error?: string };

export type ImportCity = { slug: string; bounds: ImportArea; available: boolean };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** True when OPEN_PLACES_CITIES means every city in the table (empty, *, or all). */
export function isAllCitiesConfig(raw: string): boolean {
  const v = raw.trim().toLowerCase();
  return !v || v === '*' || v === 'all';
}

/** City slugs listed in OPEN_PLACES_CITIES (empty when the value means all). */
export function configuredCitySlugs(raw: string): string[] | undefined {
  if (isAllCitiesConfig(raw)) return undefined;
  return raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Picks import targets from the cities table. `available` never filters:
 * open-data places show before booking partners launch in a city.
 */
export function selectImportCities(rows: CityRecord[], citiesConfig: string): ImportCity[] {
  const wanted = configuredCitySlugs(citiesConfig);
  const known = wanted ? new Set(wanted) : undefined;
  return rows
    .filter((c) => c.country === 'MD' && c.bounds && (!known || known.has(c.slug)))
    .map((c) => ({ slug: c.slug, bounds: c.bounds, available: c.available }));
}

/**
 * Keeps the open-data places of every Moldovan city up to date: loads OSM and
 * Overture by each city's bounds, merges them, links partner venues and stores
 * the result. Nothing is fetched per map request. One city failure does not
 * stop the others.
 */
@Injectable()
export class OpenPlacesService {
  private readonly logger = new Logger(OpenPlacesService.name);

  constructor(
    private readonly repo: OpenPlacesRepository,
    private readonly osm: OsmPlacesSource,
    private readonly overture: OverturePlacesSource,
    private readonly catalog: CatalogService,
    private readonly config: ConfigService<Env, true>,
    private readonly clock: Clock,
  ) {}

  /** Cities to import: every row in `cities` (MD) unless OPEN_PLACES_CITIES lists a subset. */
  async importCities(): Promise<ImportCity[]> {
    const rows = await this.catalog.cityRecords();
    return selectImportCities(rows, this.config.get('OPEN_PLACES_CITIES', { infer: true }));
  }

  /** City slugs for logs / import lock / freshness. */
  async cities(): Promise<string[]> {
    return (await this.importCities()).map((c) => c.slug);
  }

  /** True when there was no successful import of these cities in the refresh period. */
  async isStale(): Promise<boolean> {
    const slugs = await this.cities();
    if (!slugs.length) return false;
    const last = await this.repo.lastSuccessfulImport();
    if (!last?.finishedAt) return true;
    const ageDays = (this.clock.now().getTime() - dbDate(last.finishedAt).getTime()) / (24 * 3600_000);
    const covered = new Set(last.cities);
    return ageDays >= this.config.get('OPEN_PLACES_REFRESH_DAYS', { infer: true }) || slugs.some((c) => !covered.has(c));
  }

  async runImport(): Promise<ImportResult> {
    const targets = await this.importCities();
    const slugs = targets.map((c) => c.slug);
    const id = randomUUID();
    const startedAt = this.clock.now().toISOString();
    if (!slugs.length || !(await this.repo.tryStartImport(id, slugs, startedAt))) {
      return { status: 'skipped', places: 0, osm: 0, overture: 0 };
    }
    let osmTotal = 0;
    let overtureTotal = 0;
    let placeTotal = 0;
    let release = '';
    const errors: string[] = [];
    const gapMs = this.config.get('OPEN_PLACES_CITY_GAP_MS', { infer: true });
    try {
      const venues = await this.catalog.venueRecords();
      for (let i = 0; i < targets.length; i++) {
        const { slug, bounds: area } = targets[i]!;
        try {
          const [osm, overture] = await Promise.allSettled([this.osm.load(area), this.overture.load(area)]);
          const osmPlaces: SourcePlace[] = osm.status === 'fulfilled' ? osm.value : [];
          const ovtPlaces: SourcePlace[] = overture.status === 'fulfilled' ? overture.value.places : [];
          if (osm.status === 'rejected') errors.push(`${slug} osm: ${String(osm.reason)}`);
          if (overture.status === 'rejected') errors.push(`${slug} overture: ${String(overture.reason)}`);
          else release = overture.value.release;
          if (osm.status === 'rejected' && overture.status === 'rejected') {
            this.logger.warn(`${slug}: both sources failed; leaving existing rows`);
          } else {
            const merged = mergePlaces(osmPlaces, ovtPlaces);
            const links = linkVenues(merged, venues);
            // Prune places gone from the datasets only when both answered, so a busy server never empties the map.
            await this.repo.saveArea(area, merged, links, startedAt, osm.status === 'fulfilled' && overture.status === 'fulfilled');
            osmTotal += osmPlaces.length;
            overtureTotal += ovtPlaces.length;
            placeTotal += merged.length;
            this.logger.log(`${slug}: ${merged.length} places (OSM ${osmPlaces.length}, Overture ${ovtPlaces.length}, ${links.size} partner venues)`);
          }
        } catch (error) {
          errors.push(`${slug}: ${String(error)}`);
          this.logger.warn(`${slug}: import failed, continuing: ${String(error).slice(0, 200)}`);
        }
        if (i < targets.length - 1 && gapMs > 0) await sleep(gapMs);
      }
      const failed = placeTotal === 0 && errors.length > 0;
      await this.repo.finishImport(id, {
        status: failed ? 'failed' : 'done',
        osmCount: osmTotal,
        overtureCount: overtureTotal,
        placeCount: placeTotal,
        overtureRelease: release,
        error: errors.join('\n').slice(0, 2000),
        finishedAt: this.clock.now().toISOString(),
      });
      for (const e of errors) this.logger.warn(e);
      return { status: failed ? 'failed' : 'done', places: placeTotal, osm: osmTotal, overture: overtureTotal, release, error: errors.join('; ') || undefined };
    } catch (error) {
      await this.repo.finishImport(id, { status: 'failed', error: String(error).slice(0, 2000), finishedAt: this.clock.now().toISOString() });
      throw error;
    }
  }

  /** Not-yet-partner places in the bounds, for the map. Independent of city.available. */
  listInBounds(bounds: ImportArea, limit = 2000): Promise<OpenPlaceRecord[]> {
    return this.repo.listInBounds(bounds, limit);
  }

  /** When the data was last refreshed (ISO), for the map's source line. */
  async lastUpdated(): Promise<string | undefined> {
    const last = await this.repo.lastSuccessfulImport();
    return last?.finishedAt ? dbDate(last.finishedAt).toISOString() : undefined;
  }
}
