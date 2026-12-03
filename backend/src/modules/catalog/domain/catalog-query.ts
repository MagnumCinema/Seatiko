// Server-side filters, sort and cursor pages for GET /venues (BACKEND_TASKS №73).
// Cuisine groups mirror seatiko/apps/web/src/lib/venue-filters.ts.
import type { LocalizedString } from '../../../database/schema/columns.js';
import { bookingDisabledReason } from './booking-rules.js';

export const CATALOG_CUISINE_GROUPS: Record<string, readonly string[]> = {
  moldovan: ['moldovan'],
  european: ['european', 'mediterranean'],
  grill: ['grill', 'meat', 'pub', 'steak'],
  pizza: ['pizza', 'italian'],
  bakery: ['bakery', 'cafe', 'coffee', 'dessert'],
  wine: ['wine', 'bar'],
};

export type CatalogSort = 'recommended' | 'rating' | 'free_tables' | 'check_asc' | 'check_desc';

export type CatalogQuery = {
  cityId?: string;
  q?: string;
  free?: boolean;
  openNow?: boolean;
  minRating?: number;
  cuisine?: string[];
  priceLevel?: number;
  sort: CatalogSort;
  limit: number;
  /** Opaque cursor: last venue id of the previous page (id-ordered after the sort key). */
  cursor?: string;
  /** Optional map bounds for the catalog's map view. */
  bounds?: { south: number; west: number; north: number; east: number };
};

/** Fields the catalog filters/sort need (a subset of VenueRecord). */
export type CatalogVenue = {
  id: string;
  cityId: string;
  name: LocalizedString;
  description: LocalizedString;
  cuisine: string[];
  rating: number;
  priceLevel: number;
  address: LocalizedString;
  lat: number;
  lng: number;
  averageCheck: number;
  openNow: boolean;
  freeTables: number;
  tableCount: number;
  bookingPaused: boolean;
};

const textOf = (v: CatalogVenue) =>
  [v.name, v.description, v.address]
    .flatMap((x) => [x.ru, x.en, x.ro])
    .concat(v.cuisine)
    .join(' ')
    .toLowerCase();

export function matchesCatalog(v: CatalogVenue, q: CatalogQuery): boolean {
  if (q.cityId && q.cityId !== 'all' && v.cityId !== q.cityId) return false;
  if (q.bounds) {
    const b = q.bounds;
    if (v.lat < b.south || v.lat > b.north || v.lng < b.west || v.lng > b.east) return false;
  }
  if (q.q && !textOf(v).includes(q.q.toLowerCase())) return false;
  if (q.priceLevel && (v.priceLevel || 1) !== q.priceLevel) return false;
  if (q.minRating != null && v.rating < q.minRating) return false;
  const bookable = bookingDisabledReason(v) === null;
  if (q.free && !(v.freeTables > 0 && bookable)) return false;
  if (q.openNow && !v.openNow) return false;
  if (q.cuisine?.length) {
    const codes = new Set(q.cuisine.flatMap((id) => CATALOG_CUISINE_GROUPS[id] ?? [id]));
    if (![...codes].some((c) => v.cuisine.includes(c))) return false;
  }
  return true;
}

/** recommended = rating × 10 + 5 when bookable with free tables (same weight as the web). */
function score(v: CatalogVenue): number {
  const bookable = bookingDisabledReason(v) === null;
  return v.rating * 10 + (bookable && v.freeTables > 0 ? 5 : 0);
}

export function sortCatalog<T extends CatalogVenue>(venues: T[], sort: CatalogSort): T[] {
  const cmp = (a: T, b: T) => {
    let d = 0;
    switch (sort) {
      case 'rating':
        d = b.rating - a.rating;
        break;
      case 'free_tables':
        d = b.freeTables - a.freeTables;
        break;
      case 'check_asc':
        d = (a.averageCheck || 0) - (b.averageCheck || 0);
        break;
      case 'check_desc':
        d = (b.averageCheck || 0) - (a.averageCheck || 0);
        break;
      default:
        d = score(b) - score(a);
    }
    return d || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  };
  return [...venues].sort(cmp);
}

/** Apply cursor (exclusive) after sorting: skip until after `cursor` id. */
export function pageCatalog<T extends CatalogVenue>(sorted: T[], cursor: string | undefined, limit: number): { page: T[]; nextCursor?: string } {
  let start = 0;
  if (cursor) {
    const i = sorted.findIndex((v) => v.id === cursor);
    start = i >= 0 ? i + 1 : 0;
  }
  const page = sorted.slice(start, start + limit);
  const nextCursor = start + limit < sorted.length ? page.at(-1)?.id : undefined;
  return { page, nextCursor };
}
