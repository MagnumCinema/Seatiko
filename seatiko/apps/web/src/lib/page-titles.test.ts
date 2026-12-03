import { describe, expect, it } from "vitest";
import {
  PAGE_TITLES,
  documentTitle,
  venueDocumentTitle,
  venueMenuDocumentTitle,
} from "@/lib/page-titles";

describe("page titles", () => {
  it("has every title in every language", () => {
    const keys = Object.keys(PAGE_TITLES.ru).sort();
    for (const locale of ["en", "ro"] as const) {
      expect(Object.keys(PAGE_TITLES[locale]).sort()).toEqual(keys);
    }
    for (const copy of Object.values(PAGE_TITLES)) {
      for (const value of Object.values(copy)) expect(value.trim()).not.toBe("");
    }
  });

  it("puts the page first and the brand last", () => {
    expect(documentTitle("ru", "book")).toBe("Быстрая бронь · Seatiko");
    expect(documentTitle("en", "venues")).toBe("Catalog · Seatiko");
    expect(documentTitle("ro", "home")).toBe("Seatiko — rezervări de mese în Bălți");
    expect(venueDocumentTitle("La Plăcinte")).toBe("La Plăcinte · Seatiko");
    expect(venueMenuDocumentTitle("ru", "La Plăcinte")).toBe("La Plăcinte: меню · Seatiko");
  });

  it("keeps static titles short enough for a browser tab and search results", () => {
    for (const locale of ["ru", "en", "ro"] as const) {
      const pages = Object.keys(PAGE_TITLES[locale]).filter(
        (key) => key !== "description" && key !== "venueMenu",
      ) as Parameters<typeof documentTitle>[1][];
      for (const page of pages) {
        expect(documentTitle(locale, page).length).toBeLessThanOrEqual(60);
      }
    }
  });
});
