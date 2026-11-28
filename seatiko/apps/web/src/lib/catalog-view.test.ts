// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { CATALOG_VIEW_KEY, nextPageCount, readCatalogView, saveCatalogView } from "./catalog-view";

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
});
