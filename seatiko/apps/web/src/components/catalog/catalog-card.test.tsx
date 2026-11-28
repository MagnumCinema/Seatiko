// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Venue } from "@/lib/api";

vi.mock("next/link", () => ({
  default: (props: { href: string; className?: string; children: unknown }) =>
    createElement("a", { href: props.href, className: props.className }, props.children as never),
}));

import { LocaleProvider } from "@/components/locale-provider";
import { CurrencyProvider } from "@/components/currency-provider";
import { CatalogCard } from "./catalog-card";

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

const venue: Venue = {
  id: "venue-1",
  city_id: "city-balti",
  name: { ru: "Ла Плэчинте", en: "La Placinte", ro: "La Plăcinte" },
  description: { ru: "", en: "", ro: "" },
  cuisine: ["moldovan", "bakery", "european"],
  rating: 4.8,
  price_level: 2,
  address: { ru: "ул. Штефан чел Маре 57", en: "", ro: "" },
  lat: 47.76,
  lng: 27.93,
  average_check: 250,
  open_now: true,
  free_tables: 10,
  image_url: "",
};

function render(props: Partial<Parameters<typeof CatalogCard>[0]> = {}) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const onToggleFavorite = vi.fn();
  const onQuickBook = vi.fn();
  act(() => {
    root!.render(
      createElement(
        LocaleProvider,
        null,
        createElement(
          CurrencyProvider,
          null,
          createElement(CatalogCard, {
            venue,
            bookable: true,
            favorite: false,
            cityName: "Бельцы",
            onToggleFavorite,
            onQuickBook,
            ...props,
          }),
        ),
      ),
    );
  });
  return { el: container, onToggleFavorite, onQuickBook };
}

describe("CatalogCard", () => {
  it("shows one status pill, one meta line and two actions: quick booking and details", () => {
    const { el, onQuickBook } = render();
    expect(el.querySelectorAll(".cat-pill")).toHaveLength(1);
    expect(el.querySelector(".cat-pill")?.textContent).toContain("10");
    const meta = el.querySelector(".cat-card-meta")?.textContent ?? "";
    expect(meta).toContain("Открыто");
    expect(meta).toContain("€€ (~250 MDL)");
    // Two cuisines at most.
    expect(meta).toContain("Молдавская");
    expect(meta).not.toContain("Европейская");
    const quick = el.querySelector<HTMLButtonElement>("button.cat-card-quick");
    expect(quick?.textContent).toContain("Быстрая бронь");
    act(() => quick!.click());
    expect(onQuickBook).toHaveBeenCalledWith(venue);
    expect(el.querySelector(".cat-card-more")?.getAttribute("href")).toBe("/venues/venue-1");
    // The title link stretches over the card and opens the venue page.
    expect(el.querySelector(".cat-card-link")?.getAttribute("href")).toBe("/venues/venue-1");
  });

  it("offers no booking for a venue without online booking", () => {
    const { el } = render({ bookable: false });
    expect(el.querySelector(".cat-pill")?.className).toContain("is-soon");
    expect(el.querySelector(".cat-card-quick")).toBeNull();
    expect(el.querySelector(".cat-card-actions .cat-card-soon")?.textContent).toContain("Онлайн-бронь скоро");
    expect(el.querySelector(".cat-card-more")?.getAttribute("href")).toBe("/venues/venue-1");
    expect(el.querySelector('a[href*="book="]')).toBeNull();
  });

  it("toggles the heart without opening the venue", () => {
    const { el, onToggleFavorite } = render({ favorite: true });
    const heart = el.querySelector<HTMLButtonElement>(".cat-fav");
    expect(heart?.getAttribute("aria-pressed")).toBe("true");
    act(() => heart!.click());
    expect(onToggleFavorite).toHaveBeenCalledWith(venue);
  });
});
