// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { CATALOG_VIEW_KEY, readCatalogView, saveCatalogView } from "./catalog-view";

describe("catalog view", () => {
  beforeEach(() => localStorage.clear());

  it("defaults to the grid", () => {
    expect(readCatalogView()).toBe("grid");
    localStorage.setItem(CATALOG_VIEW_KEY, "table");
    expect(readCatalogView()).toBe("grid");
  });

  it("remembers the list view", () => {
    saveCatalogView("list");
    expect(readCatalogView()).toBe("list");
    saveCatalogView("grid");
    expect(readCatalogView()).toBe("grid");
  });
});
