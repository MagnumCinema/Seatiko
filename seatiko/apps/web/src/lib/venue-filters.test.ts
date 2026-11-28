import { describe, expect, it } from "vitest";
import type { Venue } from "./api";
import {
  EMPTY_CATALOG_FILTERS,
  TOP_RATED_MIN,
  hasCatalogFilters,
  isVenueFilter,
  matchesCatalogFilters,
  readCatalogFilters,
  toggleCatalogCuisine,
  writeCatalogFilters,
  matchesVenueFilter,
  matchesVenueQuery,
} from "./venue-filters";

function venue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: "v1",
    city_id: "city-balti",
    name: { ru: "Олива", en: "Oliva", ro: "Oliva" },
    description: { ru: "Уютный зал", en: "Cozy hall", ro: "Sală primitoare" },
    cuisine: ["italian", "pizza"],
    rating: 4.7,
    price_level: 2,
    address: { ru: "ул. Независимости 15А", en: "Independentei 15A", ro: "Str. Independenței 15A" },
    lat: 0,
    lng: 0,
    average_check: 280,
    open_now: true,
    free_tables: 0,
    image_url: "",
    ...overrides,
  };
}

describe("venue filters", () => {
  it("validates filter ids", () => {
    expect(isVenueFilter("wine")).toBe(true);
    expect(isVenueFilter("sushi")).toBe(false);
    expect(isVenueFilter(null)).toBe(false);
  });

  it("applies one shared top-rated threshold", () => {
    expect(matchesVenueFilter(venue({ rating: TOP_RATED_MIN }), "top_rated")).toBe(true);
    expect(matchesVenueFilter(venue({ rating: TOP_RATED_MIN - 0.1 }), "top_rated")).toBe(false);
  });

  it("matches cuisine groups and availability", () => {
    expect(matchesVenueFilter(venue(), "pizza")).toBe(true);
    expect(matchesVenueFilter(venue(), "wine")).toBe(false);
    expect(matchesVenueFilter(venue({ cuisine: ["wine"] }), "wine")).toBe(true);
    expect(matchesVenueFilter(venue({ free_tables: 0 }), "available")).toBe(false);
    expect(matchesVenueFilter(venue({ free_tables: 2 }), "available")).toBe(true);
  });
});

describe("venue search", () => {
  it("finds cuisines by localized labels in any language", () => {
    expect(matchesVenueQuery(venue(), "пицца")).toBe(true);
    expect(matchesVenueQuery(venue(), "итальянская")).toBe(true);
    expect(matchesVenueQuery(venue(), "Italiană")).toBe(true);
    expect(matchesVenueQuery(venue(), "pizza")).toBe(true);
    expect(matchesVenueQuery(venue(), "суши")).toBe(false);
  });

  it("searches names, descriptions and addresses in all locales", () => {
    expect(matchesVenueQuery(venue(), "олива")).toBe(true);
    expect(matchesVenueQuery(venue(), "cozy")).toBe(true);
    expect(matchesVenueQuery(venue(), "независимости")).toBe(true);
    expect(matchesVenueQuery(venue(), "   ")).toBe(true);
  });
});

describe("catalog filters", () => {
  const params = (query: string) => new URLSearchParams(query);

  it("reads toggles and several cuisines from the URL in chip order", () => {
    expect(readCatalogFilters(params("free=1&cuisine=grill,moldovan,sushi"))).toEqual({
      free: true,
      topRated: false,
      cuisines: ["moldovan", "grill"],
    });
    expect(readCatalogFilters(params(""))).toEqual(EMPTY_CATALOG_FILTERS);
  });

  it("still reads old single `filter=` links", () => {
    expect(readCatalogFilters(params("filter=available")).free).toBe(true);
    expect(readCatalogFilters(params("filter=top_rated")).topRated).toBe(true);
    expect(readCatalogFilters(params("filter=wine")).cuisines).toEqual(["wine"]);
  });

  it("writes only what is on and round-trips", () => {
    const out = new URLSearchParams();
    const filters = { free: true, topRated: true, cuisines: ["pizza", "wine"] as const };
    writeCatalogFilters(filters, out);
    expect(out.toString()).toBe("free=1&top=1&cuisine=pizza%2Cwine");
    expect(readCatalogFilters(out)).toEqual(filters);
    const empty = new URLSearchParams();
    writeCatalogFilters(EMPTY_CATALOG_FILTERS, empty);
    expect(empty.toString()).toBe("");
  });

  it("toggles cuisines on and off", () => {
    expect(toggleCatalogCuisine(["wine"], "moldovan")).toEqual(["moldovan", "wine"]);
    expect(toggleCatalogCuisine(["moldovan", "wine"], "wine")).toEqual(["moldovan"]);
    expect(hasCatalogFilters(EMPTY_CATALOG_FILTERS)).toBe(false);
    expect(hasCatalogFilters({ ...EMPTY_CATALOG_FILTERS, topRated: true })).toBe(true);
  });

  it("combines free tables with cuisines", () => {
    const freePizza = venue({ free_tables: 2 });
    const fullPizza = venue({ free_tables: 0 });
    const freeWine = venue({ free_tables: 3, cuisine: ["wine"] });
    const filters = { free: true, topRated: false, cuisines: ["pizza"] as const };
    expect(matchesCatalogFilters(freePizza, filters)).toBe(true);
    expect(matchesCatalogFilters(fullPizza, filters)).toBe(false);
    expect(matchesCatalogFilters(freeWine, filters)).toBe(false);
    expect(matchesCatalogFilters(freeWine, { ...filters, cuisines: ["pizza", "wine"] })).toBe(true);
  });

  it("does not count a venue without online booking as having free tables", () => {
    const filters = { ...EMPTY_CATALOG_FILTERS, free: true };
    expect(matchesCatalogFilters(venue({ free_tables: 4 }), filters, () => false)).toBe(false);
  });
});
