// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import {
  CATALOG_SORT_API,
  CATALOG_VIEW_KEY,
  catalogPageIsStale,
  mergeCatalogPages,
  nextPageCount,
  readCatalogView,
  saveCatalogView,
} from "./catalog-view";
import type { Venue } from "./api";

const venue = (id: string): Venue =>
  ({
    id,
    city_id: "city-balti",
    name: { ru: id, en: id, ro: id },
    description: { ru: "", en: "", ro: "" },
    cuisine: [],
    rating: 4,
    price_level: 2,
    address: { ru: "", en: "", ro: "" },
    lat: 0,
    lng: 0,
    average_check: 100,
    open_now: true,
    free_tables: 1,
    image_url: "",
  }) as Venue;

describe("catalog view", () => {
  beforeEach(() => localStorage.clear());

  it("defaults to the grid", () => {
    expect(readCatalogView()).toBe("grid");
    localStorage.setItem(CATALOG_VIEW_KEY, "table");
    expect(readCatalogView()).toBe("grid");
  });

  it("remembers the list and map views", () => {
    saveCatalogView("map");
    expect(readCatalogView()).toBe("map");
    saveCatalogView("list");
    expect(readCatalogView()).toBe("list");
    saveCatalogView("grid");
    expect(readCatalogView()).toBe("grid");
  });
});

describe("show more", () => {
  it("adds a page, or what is left", () => {
    expect(nextPageCount(8, 14)).toBe(6);
    expect(nextPageCount(8, 30)).toBe(8);
    expect(nextPageCount(14, 14)).toBe(0);
  });

  it("maps UI sort ids to the API", () => {
    expect(CATALOG_SORT_API.tables).toBe("free_tables");
    expect(CATALOG_SORT_API.recommended).toBe("recommended");
  });

  it("appends pages without duplicate ids", () => {
    const first = [venue("a"), venue("b")];
    expect(mergeCatalogPages(first, [venue("b"), venue("c")]).map((v) => v.id)).toEqual(["a", "b", "c"]);
    expect(mergeCatalogPages(first, []).map((v) => v.id)).toEqual(["a", "b"]);
  });

  it("marks a late page stale when the query generation moved on", () => {
    expect(catalogPageIsStale(1, 1)).toBe(false);
    expect(catalogPageIsStale(1, 2)).toBe(true);
  });
});
