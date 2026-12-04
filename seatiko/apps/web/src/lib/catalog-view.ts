import type { Venue } from "@/lib/api";

/** Grid, list or map on /venues, remembered in this browser so it survives navigation. */
export const CATALOG_VIEWS = ["grid", "list", "map"] as const;
export type CatalogView = (typeof CATALOG_VIEWS)[number];

export const CATALOG_VIEW_KEY = "seatiko_catalog_view";

export function isCatalogView(value: unknown): value is CatalogView {
  return typeof value === "string" && (CATALOG_VIEWS as readonly string[]).includes(value);
}

export function readCatalogView(): CatalogView {
  try {
    const stored = localStorage.getItem(CATALOG_VIEW_KEY);
    return isCatalogView(stored) ? stored : "grid";
  } catch {
    return "grid";
  }
}

export function saveCatalogView(view: CatalogView): void {
  try {
    localStorage.setItem(CATALOG_VIEW_KEY, view);
  } catch {
    /* private mode: the view just isn't remembered */
  }
}

/** First page and each "Show more" page (GET /venues `limit`, BACKEND_TASKS №73). */
export const CATALOG_PAGE_SIZE = 8;

/** UI sort id → GET /venues `sort` (tables → free_tables). */
export const CATALOG_SORT_API = {
  recommended: "recommended",
  rating: "rating",
  tables: "free_tables",
  check_asc: "check_asc",
  check_desc: "check_desc",
} as const;

export type CatalogSortId = keyof typeof CATALOG_SORT_API;

/** How many cards "Show N more" adds next. */
export function nextPageCount(shown: number, total: number, pageSize = CATALOG_PAGE_SIZE): number {
  return Math.max(0, Math.min(pageSize, total - shown));
}

/** Append a page without repeating ids already shown. */
export function mergeCatalogPages(prev: readonly Venue[], next: readonly Venue[]): Venue[] {
  if (next.length === 0) return prev.length ? [...prev] : [];
  const seen = new Set(prev.map((venue) => venue.id));
  const added = next.filter((venue) => !seen.has(venue.id));
  return added.length === 0 ? [...prev] : [...prev, ...added];
}

/**
 * True when a "load more" response belongs to an older filters/search/sort query.
 * Bump `currentGeneration` when the first page starts so late pages are dropped.
 */
export function catalogPageIsStale(startedGeneration: number, currentGeneration: number): boolean {
  return startedGeneration !== currentGeneration;
}
