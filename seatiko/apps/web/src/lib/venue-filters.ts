import type { Venue } from "@/lib/api";
import { getSiteCopy } from "@/lib/site-copy";

export const VENUE_FILTER_IDS = [
  "all",
  "available",
  "top_rated",
  "moldovan",
  "european",
  "grill",
  "pizza",
  "bakery",
  "wine",
] as const;

export type VenueFilter = (typeof VENUE_FILTER_IDS)[number];

export const TOP_RATED_MIN = 4.8;

const CUISINE_GROUPS: Partial<Record<VenueFilter, readonly string[]>> = {
  moldovan: ["moldovan"],
  european: ["european", "mediterranean"],
  grill: ["grill", "meat", "pub", "steak"],
  pizza: ["pizza", "italian"],
  bakery: ["bakery", "cafe", "coffee", "dessert"],
  wine: ["wine", "bar"],
};

export function isVenueFilter(value: string | null | undefined): value is VenueFilter {
  return !!value && (VENUE_FILTER_IDS as readonly string[]).includes(value);
}

export function matchesVenueFilter(venue: Venue, filter: VenueFilter): boolean {
  if (filter === "all") return true;
  if (filter === "available") return venue.free_tables > 0;
  if (filter === "top_rated") return venue.rating >= TOP_RATED_MIN;
  const group = CUISINE_GROUPS[filter] ?? [];
  return (venue.cuisine ?? []).some((code) => group.includes(code));
}

// Cuisine codes are matched by their labels in every locale, so "пицца" finds `pizza`
// regardless of the current UI language.
const CUISINE_SEARCH_TERMS: Record<string, string> = (() => {
  const terms: Record<string, string[]> = {};
  for (const locale of ["ru", "en", "ro"] as const) {
    const copy = getSiteCopy(locale);
    const labels: Record<string, string> = {
      ...copy.discover.chips,
      ...copy.catalog.cuisines,
    };
    for (const [code, label] of Object.entries(labels)) {
      (terms[code] ??= [code]).push(label);
    }
  }
  return Object.fromEntries(
    Object.entries(terms).map(([code, list]) => [code, list.join(" ").toLowerCase()]),
  );
})();

export function matchesVenueQuery(venue: Venue, rawQuery: string): boolean {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return true;
  const fields = [venue.name, venue.description, venue.address].flatMap((value) =>
    value ? [value.ru, value.en, value.ro] : [],
  );
  const cuisines = (venue.cuisine ?? []).map((code) => CUISINE_SEARCH_TERMS[code] ?? code);
  return [...fields, ...cuisines].some((text) => (text ?? "").toLowerCase().includes(query));
}

/** Cuisine chips of the /venues catalog (several can be on at once). */
export const CATALOG_CUISINE_IDS = ["moldovan", "european", "grill", "pizza", "bakery", "wine"] as const;
export type CatalogCuisine = (typeof CATALOG_CUISINE_IDS)[number];

export const CATALOG_PRICE_LEVELS = [1, 2, 3] as const;
export type CatalogPrice = 0 | (typeof CATALOG_PRICE_LEVELS)[number];

/** All cities (no city filter). */
export const CATALOG_ALL_CITIES = "all";

/**
 * Catalog filters: "open now", "free tables" and "4.8+" are toggles that combine with each
 * other, with one price level, one city and any number of cuisines (a venue matches when it
 * has one of the picked cuisines).
 */
export type CatalogFilters = {
  open: boolean;
  free: boolean;
  topRated: boolean;
  cuisines: readonly CatalogCuisine[];
  /** 0 = any check; 1–3 = €, €€, €€€ (`price_level`). */
  price: CatalogPrice;
  /** City id or CATALOG_ALL_CITIES. */
  city: string;
};

export const EMPTY_CATALOG_FILTERS: CatalogFilters = {
  open: false,
  free: false,
  topRated: false,
  cuisines: [],
  price: 0,
  city: CATALOG_ALL_CITIES,
};

function readPrice(value: string | null): CatalogPrice {
  const level = Number(value);
  return (CATALOG_PRICE_LEVELS as readonly number[]).includes(level) ? (level as CatalogPrice) : 0;
}

function isCatalogCuisine(value: string): value is CatalogCuisine {
  return (CATALOG_CUISINE_IDS as readonly string[]).includes(value);
}

/**
 * Filters from the URL: `open=1`, `free=1`, `top=1`, `cuisine=moldovan,grill`, `price=2`,
 * `city=city-balti` (old `filter=` links still work).
 */
export function readCatalogFilters(params: Pick<URLSearchParams, "get">): CatalogFilters {
  const picked = (params.get("cuisine") ?? "").split(",").filter(isCatalogCuisine);
  const legacy = params.get("filter");
  const free = params.get("free") === "1" || legacy === "available";
  const topRated = params.get("top") === "1" || legacy === "top_rated";
  if (legacy && isCatalogCuisine(legacy)) picked.push(legacy);
  const city = (params.get("city") ?? "").trim();
  return {
    open: params.get("open") === "1",
    free,
    topRated,
    // URL order does not matter: keep the chip order so the same filters give the same URL.
    cuisines: CATALOG_CUISINE_IDS.filter((id) => picked.includes(id)),
    price: readPrice(params.get("price")),
    city: /^[\w-]{1,64}$/.test(city) ? city : CATALOG_ALL_CITIES,
  };
}

export function writeCatalogFilters(filters: CatalogFilters, params: URLSearchParams): void {
  if (filters.city !== CATALOG_ALL_CITIES) params.set("city", filters.city);
  if (filters.open) params.set("open", "1");
  if (filters.free) params.set("free", "1");
  if (filters.topRated) params.set("top", "1");
  if (filters.cuisines.length) params.set("cuisine", filters.cuisines.join(","));
  if (filters.price) params.set("price", String(filters.price));
}

export function toggleCatalogCuisine(
  cuisines: readonly CatalogCuisine[],
  id: CatalogCuisine,
): CatalogCuisine[] {
  const next = cuisines.includes(id) ? cuisines.filter((c) => c !== id) : [...cuisines, id];
  return CATALOG_CUISINE_IDS.filter((c) => next.includes(c));
}

export function hasCatalogFilters(filters: CatalogFilters): boolean {
  return countCatalogFilters(filters) > 0;
}

/** How many filters are on (the number on the phone's "Filters" button counts the sheet ones). */
export function countCatalogFilters(
  filters: CatalogFilters,
  only?: readonly ("open" | "free" | "topRated" | "cuisines" | "price" | "city")[],
): number {
  const counts = {
    open: filters.open ? 1 : 0,
    free: filters.free ? 1 : 0,
    topRated: filters.topRated ? 1 : 0,
    cuisines: filters.cuisines.length,
    price: filters.price ? 1 : 0,
    city: filters.city !== CATALOG_ALL_CITIES ? 1 : 0,
  };
  return (only ?? (Object.keys(counts) as (keyof typeof counts)[])).reduce((sum, key) => sum + counts[key], 0);
}

/** `isBookable` decides "free tables": a venue without online booking has none to offer. */
export function matchesCatalogFilters(
  venue: Venue,
  filters: CatalogFilters,
  isBookable: (venue: Venue) => boolean = () => true,
): boolean {
  if (filters.city !== CATALOG_ALL_CITIES && venue.city_id !== filters.city) return false;
  if (filters.open && !venue.open_now) return false;
  if (filters.price && (venue.price_level || 1) !== filters.price) return false;
  if (filters.free && !(venue.free_tables > 0 && isBookable(venue))) return false;
  if (filters.topRated && !matchesVenueFilter(venue, "top_rated")) return false;
  if (filters.cuisines.length && !filters.cuisines.some((id) => matchesVenueFilter(venue, id))) {
    return false;
  }
  return true;
}

/** Query fields for GET /venues from the catalog URL filters (BACKEND_TASKS №73). */
export function catalogApiFilters(filters: CatalogFilters): {
  cityId: string;
  free?: boolean;
  openNow?: boolean;
  minRating?: number;
  cuisine?: CatalogCuisine[];
  priceLevel?: number;
} {
  return {
    cityId: filters.city || CATALOG_ALL_CITIES,
    ...(filters.free ? { free: true } : {}),
    ...(filters.open ? { openNow: true } : {}),
    ...(filters.topRated ? { minRating: TOP_RATED_MIN } : {}),
    ...(filters.cuisines.length ? { cuisine: [...filters.cuisines] } : {}),
    ...(filters.price ? { priceLevel: filters.price } : {}),
  };
}
