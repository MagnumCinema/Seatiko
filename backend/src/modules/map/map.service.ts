import { Injectable } from '@nestjs/common';
import { badRequest, notFound } from '../../core/errors/domain-error.js';
import { MOLDOVA_BOUNDS } from '../../database/reference/cities.js';
import { GoogleMapsConfig } from '../../integrations/google/google-maps.config.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { countFilters, parsePrefs, prefsEmpty } from '../discover/domain/prefs.js';
import type { VenueRecord } from '../catalog/catalog.repository.js';
import type { OpenPlaceRecord } from '../open-places/open-places.repository.js';
import { OpenPlacesService } from '../open-places/open-places.service.js';
import { type Bounds, centerOf, contains, intersectBounds, matchesSearch, parseBool, searchTerms } from './domain/map-search.js';

export type MapPlacesQuery = {
  city_id?: string;
  bounds?: string;
  lang?: string;
  include_google?: string;
  bookable_only?: string;
  /** BACKEND_TASKS №71: only places open right now. */
  open_now?: string;
  /** Comma-separated amenity flags (terrace, parking, wifi…). */
  features?: string;
  q?: string;
  lat?: string;
  lng?: string;
  [filter: string]: string | undefined;
};

/** Attribution the map must show for the open data it draws. */
export const OPEN_DATA_ATTRIBUTION = '© OpenStreetMap contributors · Overture Maps Foundation';

const omitEmpty = <T extends Record<string, unknown>>(o: T) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0)));

function coverOf(v: VenueRecord): string | undefined {
  return v.photoUrls[0] || v.imageUrl || undefined;
}

/** ≈160 px wide Unsplash/CDN hint when the cover URL supports width params; else the cover itself. */
function thumbOf(cover: string | undefined): string | undefined {
  if (!cover) return undefined;
  if (/[?&]w=\d+/.test(cover)) return cover.replace(/([?&]w=)\d+/, '$1160');
  if (cover.includes('images.unsplash.com')) {
    const join = cover.includes('?') ? '&' : '?';
    return `${cover}${join}w=160&q=60`;
  }
  return cover;
}

function venuePlace(v: VenueRecord, bookable: boolean) {
  const cover = coverOf(v);
  return {
    id: v.id,
    name: v.name,
    lat: v.lat,
    lng: v.lng,
    address: v.address,
    ...omitEmpty({ rating: v.rating || undefined, google_place_id: v.googlePlaceId.replace(/^places\//, '') }),
    in_database: true,
    bookable,
    venue_id: v.id,
    free_tables: v.freeTables,
    open_now: v.openNow,
    ...omitEmpty({
      cuisine: v.cuisine,
      price_level: v.priceLevel || undefined,
      average_check: v.averageCheck || undefined,
      website: v.website,
      hours_text: v.hoursText,
      venue_type: v.venueType || undefined,
      cover_url: cover,
      thumbnail_url: thumbOf(cover),
      features: v.features?.length ? v.features : undefined,
    }),
  };
}

function openPlace(p: OpenPlaceRecord) {
  return {
    id: p.id,
    name: p.name,
    lat: p.lat,
    lng: p.lng,
    address: p.address,
    in_database: false,
    bookable: false,
    free_tables: 0,
    open_now: undefined,
    ...omitEmpty({
      cuisine: p.cuisine,
      website: p.website,
      phone: p.phone,
      opening_hours: p.openingHours,
      features: p.features?.length ? p.features : undefined,
      venue_type: p.category || undefined,
    }),
    category: p.category,
    sources: p.sources,
  };
}

/** Map of the site: partner venues from the database plus open-data places around them. */
@Injectable()
export class MapService {
  constructor(
    private readonly catalog: CatalogService,
    private readonly openPlaces: OpenPlacesService,
    private readonly google: GoogleMapsConfig,
  ) {}

  async config() {
    const keys = this.google.current();
    return { cities: await this.catalog.listCities(), country_bounds: MOLDOVA_BOUNDS, google_maps_key: keys.browserKey, google_maps_id: keys.mapId };
  }

  async places(query: MapPlacesQuery) {
    const cityId = query.city_id ?? 'city-balti';
    let bounds: Bounds = MOLDOVA_BOUNDS;
    let venueCity: string | undefined;
    if (cityId !== 'all') {
      const city = (await this.catalog.listCities()).find((c) => c.id === cityId);
      if (!city || city.country !== 'MD') throw notFound('city_not_found');
      bounds = city.bounds;
      venueCity = city.id;
    }
    if (query.bounds !== undefined) {
      const clipped = intersectBounds(bounds, query.bounds);
      if (!clipped) throw badRequest('invalid_map_bounds');
      bounds = clipped;
    }
    const lang = query.lang ?? 'ru';
    if (!['ru', 'ro', 'en'].includes(lang)) throw badRequest('invalid_map_language');
    const includeOthers = parseBool(query.include_google, true);
    if (includeOthers === undefined) throw badRequest('invalid_include_google');
    const bookableOnly = parseBool(query.bookable_only, false);
    if (bookableOnly === undefined) throw badRequest('invalid_bookable_only');
    const openNowOnly = parseBool(query.open_now, false);
    if (openNowOnly === undefined) throw badRequest('invalid_open_now');
    const featureNeed = (query.features ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const q = (query.q ?? '').trim();
    if (Array.from(q).length > 100) throw badRequest('invalid_map_query');
    const terms = searchTerms(q);

    const [venues, bookable] = await Promise.all([this.catalog.venueRecords(venueCity), this.catalog.bookableVenueIds()]);
    const partners = venues
      .filter((v) => contains(bounds, v.lat, v.lng) && (!bookableOnly || bookable.has(v.id)))
      .filter((v) => !openNowOnly || v.openNow)
      .filter((v) => !featureNeed.length || featureNeed.every((f) => (v.features ?? []).includes(f)))
      .filter((v) => !terms.length || matchesSearch(v, terms))
      .map((v) => venuePlace(v, bookable.has(v.id)));

    const others =
      includeOthers && !bookableOnly
        ? (await this.openPlaces.listInBounds(bounds))
            .filter((p) => !featureNeed.length || featureNeed.every((f) => (p.features ?? []).includes(f)))
            // Open-data places have no live open_now; hide them when the chip asks for open now.
            .filter((p) => !openNowOnly)
            .filter((p) => !terms.length || matchesSearch(p, terms))
            .map(openPlace)
        : [];

    const places = [...partners, ...others];
    // "Найдено: N" for /discover: counts with the same hard filters as the web (incl. type/occasion).
    const prefs = parsePrefs(query);
    let filters: ReturnType<typeof countFilters> | undefined;
    if (!prefsEmpty(prefs)) {
      const lat = Number(query.lat);
      const lng = Number(query.lng);
      const origin = query.lat && query.lng && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : undefined;
      filters = countFilters(places, prefs, origin);
    }

    return {
      city_id: cityId,
      country: 'MD',
      center: centerOf(bounds),
      bounds,
      places,
      source: {
        // Google Places is not queried live (cost and storage terms); places come from open data.
        google_enabled: false,
        google_status: 'not_requested',
        google_count: 0,
        database_count: partners.length,
        open_data_count: others.length,
        open_data_updated_at: (await this.openPlaces.lastUpdated()) ?? null,
        attribution: OPEN_DATA_ATTRIBUTION,
      },
      ...(filters ? { filters } : {}),
    };
  }

  /** Rating, photos and reviews of a venue page; from our database (no live Google). */
  async venuePlaces(id: string) {
    const v = await this.catalog.getVenueRecord(id);
    const photos = v.photoUrls.length ? v.photoUrls : v.imageUrl ? [v.imageUrl] : [];
    // Google-imported reviews: keep source, add lang + ISO date when relative_time was the only clock.
    const reviews = (v.reviews ?? []).map((r) => {
      const lang = guessReviewLang(r.text);
      return omitEmpty({
        author: r.author,
        rating: r.rating,
        text: r.text,
        source: r.source || 'google',
        lang,
        published_at: isoFromRelative(r.relative_time),
        profile_url: r.profile_url,
      });
    });
    return {
      source: 'local',
      google_place_id: v.googlePlaceId,
      rating: v.rating,
      review_count: v.reviewCount,
      photo_urls: photos,
      reviews,
      live_google: false,
    };
  }
}

function guessReviewLang(text: string): 'ru' | 'en' | 'ro' {
  if (/[а-яё]/i.test(text)) return 'ru';
  if (/[ăâîșțşţ]/i.test(text)) return 'ro';
  return 'en';
}

/** Best-effort ISO date from Google's Russian relative string; undefined when unknown. */
function isoFromRelative(relative?: string): string | undefined {
  if (!relative) return undefined;
  const now = Date.now();
  const m = /(\d+)\s*(день|дня|дней|day|days|zi|zile|недел|week|săpt|sapt|месяц|month|lun)/i.exec(relative);
  if (!m) return undefined;
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  const day = 86_400_000;
  let ms = n * day;
  if (/недел|week|săpt|sapt/.test(unit)) ms = n * 7 * day;
  else if (/месяц|month|lun/.test(unit)) ms = n * 30 * day;
  return new Date(now - ms).toISOString();
}
