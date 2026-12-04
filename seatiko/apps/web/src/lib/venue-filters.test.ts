import { describe, expect, it } from "vitest";
import type { Venue } from "./api";
import {
  EMPTY_CATALOG_FILTERS,
  catalogApiFilters,
  countCatalogFilters,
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
      ...EMPTY_CATALOG_FILTERS,
      free: true,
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
    const filters = {
      ...EMPTY_CATALOG_FILTERS,
      open: true,
      free: true,
      topRated: true,
      cuisines: ["pizza", "wine"] as const,
      price: 2 as const,
      city: "city-balti",
    };
    writeCatalogFilters(filters, out);
    expect(out.toString()).toBe("city=city-balti&open=1&free=1&top=1&cuisine=pizza%2Cwine&price=2");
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
    const filters = { ...EMPTY_CATALOG_FILTERS, free: true, cuisines: ["pizza"] as const };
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

describe("catalog filters: open now, price, city", () => {
  it("ignores bad price and city values in the URL", () => {
    const read = readCatalogFilters(new URLSearchParams("price=9&city=<x>"));
    expect(read.price).toBe(0);
    expect(read.city).toBe("all");
  });

  it("filters by open now, price level and city together", () => {
    const filters = { ...EMPTY_CATALOG_FILTERS, open: true, price: 2 as const, city: "city-balti" };
    expect(matchesCatalogFilters(venue({ open_now: true, price_level: 2 }), filters)).toBe(true);
    expect(matchesCatalogFilters(venue({ open_now: false, price_level: 2 }), filters)).toBe(false);
    expect(matchesCatalogFilters(venue({ open_now: true, price_level: 3 }), filters)).toBe(false);
    expect(matchesCatalogFilters(venue({ open_now: true, price_level: 2, city_id: "city-chisinau" }), filters)).toBe(false);
  });

  it("counts filters, optionally only some kinds", () => {
    const filters = { ...EMPTY_CATALOG_FILTERS, open: true, cuisines: ["wine", "pizza"] as const, price: 1 as const };
    expect(countCatalogFilters(filters)).toBe(4);
    expect(countCatalogFilters(filters, ["price", "city"])).toBe(1);
  });

  it("maps filters to GET /venues query fields", () => {
    expect(
      catalogApiFilters({
        ...EMPTY_CATALOG_FILTERS,
        open: true,
        free: true,
        topRated: true,
        cuisines: ["moldovan", "grill"],
        price: 2,
        city: "city-balti",
      }),
    ).toEqual({
      cityId: "city-balti",
      free: true,
      openNow: true,
      minRating: TOP_RATED_MIN,
      cuisine: ["moldovan", "grill"],
      priceLevel: 2,
    });
  });
});
