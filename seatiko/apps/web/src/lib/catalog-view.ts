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

/** Cards shown at first and added by each "Show more" (until the API pages, BACKEND_TASKS №73). */
export const CATALOG_PAGE_SIZE = 8;

/** How many cards "Show N more" adds next. */
export function nextPageCount(shown: number, total: number, pageSize = CATALOG_PAGE_SIZE): number {
  return Math.max(0, Math.min(pageSize, total - shown));
}
