/** Grid or list on /venues, remembered in this browser so it survives navigation. */
export type CatalogView = "grid" | "list";

export const CATALOG_VIEW_KEY = "seatiko_catalog_view";

export function readCatalogView(): CatalogView {
  try {
    return localStorage.getItem(CATALOG_VIEW_KEY) === "list" ? "list" : "grid";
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
