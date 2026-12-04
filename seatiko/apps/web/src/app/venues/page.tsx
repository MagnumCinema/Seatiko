"use client";

import "@/app/catalog.css";
import { useCallback, useEffect, useMemo, useRef, useState, Suspense } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { SelectMenu } from "@/components/ui/select-menu";
import { ScrollerFade } from "@/components/ui/scroller-fade";
import { Button, ButtonLink } from "@/components/ui/button";
import { useLocale, type Locale } from "@/components/locale-provider";
import { CatalogCard, CatalogCardSkeleton } from "@/components/catalog/catalog-card";
import { CatalogFilterSheet, type SheetDraft } from "@/components/catalog/catalog-filter-sheet";
import { useCatalogQuickBook } from "@/components/catalog/catalog-quick-book";
import { CatalogVenueMap } from "@/components/venue-map";
import { SearchIcon, SparklesIcon } from "@/components/venue-icons";
import { getSiteCopy } from "@/lib/site-copy";
import {
  fetchCatalogVenues,
  fetchCities,
  fetchMapPlaces,
  fetchMe,
  getToken,
  pickLocale,
  priceLevelLabel,
  type City,
  type Venue,
} from "@/lib/api";
import {
  CATALOG_ALL_CITIES,
  CATALOG_CUISINE_IDS,
  CATALOG_PRICE_LEVELS,
  EMPTY_CATALOG_FILTERS,
  catalogApiFilters,
  countCatalogFilters,
  hasCatalogFilters,
  readCatalogFilters,
  toggleCatalogCuisine,
  writeCatalogFilters,
  type CatalogFilters,
  type CatalogPrice,
} from "@/lib/venue-filters";
import { isCatalogVenueBookable } from "@/lib/venue-page";
import { useVenueFavorites } from "@/lib/use-venue-favorites";
import {
  CATALOG_PAGE_SIZE,
  CATALOG_SORT_API,
  catalogPageIsStale,
  mergeCatalogPages,
  nextPageCount,
  readCatalogView,
  saveCatalogView,
  type CatalogView,
} from "@/lib/catalog-view";
import { AUTH_CHANGE_EVENT } from "@/lib/header-auth";
import { usePageTitle } from "@/lib/use-document-title";

const SORT_IDS = [
  "recommended",
  "rating",
  "tables",
  "check_asc",
  "check_desc",
] as const;

type SortOption = (typeof SORT_IDS)[number];

function isSortOption(value: string | null): value is SortOption {
  return !!value && (SORT_IDS as readonly string[]).includes(value);
}

const SEARCH_URL_DEBOUNCE_MS = 300;

function catalogParams(query: string, filters: CatalogFilters, sort: SortOption): string {
  const params = new URLSearchParams();
  if (query.trim()) params.set("q", query.trim());
  writeCatalogFilters(filters, params);
  if (sort !== "recommended") params.set("sort", sort);
  return params.toString();
}

type PluralForms = { one: string; few: string; many: string; other: string };

function pluralForm(locale: Locale, count: number, forms: PluralForms): string {
  const rule = new Intl.PluralRules(locale).select(count);
  return rule === "one" || rule === "few" || rule === "many" ? forms[rule] : forms.other;
}

function fill(template: string, params: Record<string, string | number>): string {
  return Object.entries(params).reduce(
    (text, [key, value]) => text.split(`{${key}}`).join(String(value)),
    template,
  );
}

const ICON = {
  width: 16,
  height: 16,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2.2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

function GridIcon() {
  return (
    <svg {...ICON}>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
    </svg>
  );
}

function ListIcon() {
  return (
    <svg {...ICON}>
      <line x1="9" y1="6" x2="21" y2="6" />
      <line x1="9" y1="12" x2="21" y2="12" />
      <line x1="9" y1="18" x2="21" y2="18" />
      <rect x="3" y="4.5" width="3" height="3" rx="0.8" />
      <rect x="3" y="10.5" width="3" height="3" rx="0.8" />
      <rect x="3" y="16.5" width="3" height="3" rx="0.8" />
    </svg>
  );
}

function MapIcon() {
  return (
    <svg {...ICON}>
      <path d="M9 4 3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5z" />
      <path d="M9 4v13.5M15 6.5V20" />
    </svg>
  );
}

function FilterIcon() {
  return (
    <svg {...ICON}>
      <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
      <circle cx="16" cy="6" r="2" />
      <circle cx="10" cy="12" r="2" />
      <circle cx="18" cy="18" r="2" />
    </svg>
  );
}

function ViewSwitch({
  view,
  onChange,
  labels,
  ariaLabel,
  className,
}: {
  view: CatalogView;
  onChange: (view: CatalogView) => void;
  labels: Record<CatalogView, string>;
  ariaLabel: string;
  className: string;
}) {
  const items: { id: CatalogView; icon: React.ReactNode }[] = [
    { id: "grid", icon: <GridIcon /> },
    { id: "list", icon: <ListIcon /> },
    { id: "map", icon: <MapIcon /> },
  ];
  return (
    <div className={`seg cat-view ${className}`} role="group" aria-label={ariaLabel}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          className={`seg-item cat-view-btn${view === item.id ? " is-active" : ""}`}
          aria-pressed={view === item.id}
          aria-label={labels[item.id]}
          title={labels[item.id]}
          data-view={item.id}
          onClick={() => onChange(item.id)}
        >
          {item.icon}
          <span className="cat-view-label" aria-hidden="true">
            {labels[item.id]}
          </span>
        </button>
      ))}
    </div>
  );
}

function VenuesCatalogContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { locale } = useLocale();
  const copy = getSiteCopy(locale).catalog;

  const paramsKey = searchParams.toString();
  const readQuery = () => searchParams.get("q") ?? "";
  const readSort = (): SortOption => {
    const value = searchParams.get("sort");
    return isSortOption(value) ? value : "recommended";
  };

  const [venues, setVenues] = useState<Venue[]>([]);
  const [total, setTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | undefined>();
  /** Fallback until every card has `bookable` from GET /venues (№60). */
  const [bookableIds, setBookableIds] = useState<ReadonlySet<string> | null>(null);
  const [cities, setCities] = useState<City[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [searchQuery, setSearchQuery] = useState(readQuery);
  const [filters, setFilters] = useState<CatalogFilters>(() => readCatalogFilters(searchParams));
  const [sortBy, setSortBy] = useState<SortOption>(readSort);
  const [viewMode, setViewMode] = useState<CatalogView>("grid");
  const [sheetOpen, setSheetOpen] = useState(false);
  const favorites = useVenueFavorites();
  const loadFavorites = favorites.load;
  const moreSentinelRef = useRef<HTMLDivElement | null>(null);
  const loadingMoreRef = useRef(false);
  const nextCursorRef = useRef<string | undefined>(undefined);
  /** Bumped when the first page starts so a late "load more" cannot merge into a new filter. */
  const queryGenerationRef = useRef(0);
  const loadMoreAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    nextCursorRef.current = nextCursor;
  }, [nextCursor]);

  const catalogQuery = useCallback(
    (query: string, nextFilters: CatalogFilters, sort: SortOption, cursor?: string) => ({
      ...catalogApiFilters(nextFilters),
      q: query.trim() || undefined,
      sort: CATALOG_SORT_API[sort],
      limit: CATALOG_PAGE_SIZE,
      cursor,
    }),
    [],
  );

  // After a booking the free-table counts change: reload the first page quietly.
  const quickBook = useCatalogQuickBook(() => {
    setReloadKey((key) => key + 1);
  });

  // URL → state: adopt external URL changes (back/forward, links), but not our own writes,
  // so text typed while a write is in flight is not overwritten.
  const [syncedParamsKey, setSyncedParamsKey] = useState(paramsKey);
  const [lastWrittenKey, setLastWrittenKey] = useState<string | null>(null);
  if (syncedParamsKey !== paramsKey) {
    setSyncedParamsKey(paramsKey);
    if (paramsKey !== lastWrittenKey) {
      setSearchQuery(readQuery());
      setFilters(readCatalogFilters(searchParams));
      setSortBy(readSort());
    }
  }

  const resultsKey = catalogParams(searchQuery, filters, sortBy);

  // State → URL
  useEffect(() => {
    if (resultsKey === paramsKey) return;
    const timer = setTimeout(() => {
      setLastWrittenKey(resultsKey);
      router.replace(resultsKey ? `${pathname}?${resultsKey}` : pathname, { scroll: false });
    }, SEARCH_URL_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [resultsKey, paramsKey, pathname, router]);

  // Grid / list / map is remembered in this browser.
  useEffect(() => {
    const stored = readCatalogView();
    queueMicrotask(() => setViewMode(stored));
  }, []);

  const changeView = (view: CatalogView) => {
    setViewMode(view);
    saveCatalogView(view);
  };

  // Signed in: favorites on the account (PATCH /me); signed out: this browser's list.
  useEffect(() => {
    let alive = true;
    const sync = () => {
      const resolveUser = getToken() ? fetchMe().catch(() => null) : Promise.resolve(null);
      void resolveUser.then((user) => {
        if (alive) loadFavorites(user);
      });
    };
    sync();
    window.addEventListener(AUTH_CHANGE_EVENT, sync);
    return () => {
      alive = false;
      window.removeEventListener(AUTH_CHANGE_EVENT, sync);
    };
  }, [loadFavorites]);

  // Cities + optional bookable fallback once; catalog pages refetch on filters / reload.
  useEffect(() => {
    let alive = true;
    Promise.all([
      fetchMapPlaces("all", { includeGoogle: false, locale: "ru" })
        .then(
          (data) =>
            new Set(
              data.places.flatMap((place) =>
                place.in_database && place.bookable && place.venue_id ? [place.venue_id] : [],
              ),
            ) as ReadonlySet<string>,
        )
        .catch(() => null),
      fetchCities().catch(() => [] as City[]),
    ]).then(([bookable, cityList]) => {
      if (!alive) return;
      setBookableIds(bookable);
      setCities(cityList);
    });
    return () => {
      alive = false;
    };
  }, []);

  // First page (and quiet reloads): filters / sort / q go to GET /venues with cursor pages.
  useEffect(() => {
    // Invalidate any in-flight "load more" for the previous query immediately.
    queryGenerationRef.current += 1;
    loadMoreAbortRef.current?.abort();
    loadMoreAbortRef.current = null;
    loadingMoreRef.current = false;

    let alive = true;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      setLoadError(false);
      setNextCursor(undefined);
      setLoadingMore(false);
      void fetchCatalogVenues({
        ...catalogQuery(searchQuery, filters, sortBy),
        signal: controller.signal,
      })
        .then((page) => {
          if (!alive) return;
          setVenues(page.venues);
          setTotal(page.total);
          setNextCursor(page.next_cursor);
          setLoadError(false);
        })
        .catch((error: unknown) => {
          if (!alive || (error instanceof DOMException && error.name === "AbortError")) return;
          setVenues([]);
          setTotal(0);
          setNextCursor(undefined);
          setLoadError(true);
        })
        .finally(() => {
          if (alive) setLoading(false);
        });
    }, SEARCH_URL_DEBOUNCE_MS);
    return () => {
      alive = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, [catalogQuery, filters, reloadKey, searchQuery, sortBy]);

  const loadMore = useCallback(async () => {
    const cursor = nextCursorRef.current;
    if (!cursor || loadingMoreRef.current) return;
    const generation = queryGenerationRef.current;
    const controller = new AbortController();
    loadMoreAbortRef.current?.abort();
    loadMoreAbortRef.current = controller;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const page = await fetchCatalogVenues({
        ...catalogQuery(searchQuery, filters, sortBy, cursor),
        signal: controller.signal,
      });
      if (catalogPageIsStale(generation, queryGenerationRef.current)) return;
      setVenues((prev) => mergeCatalogPages(prev, page.venues));
      setTotal(page.total);
      setNextCursor(page.next_cursor);
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      /* keep the list already shown; the button stays for a retry */
    } finally {
      if (loadMoreAbortRef.current === controller) loadMoreAbortRef.current = null;
      if (!catalogPageIsStale(generation, queryGenerationRef.current)) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  }, [catalogQuery, filters, searchQuery, sortBy]);

  // Map view needs every matching pin: keep paging until the cursor ends.
  useEffect(() => {
    if (viewMode !== "map" || loading || !nextCursor || loadingMore) return;
    void loadMore();
  }, [viewMode, loading, nextCursor, loadingMore, loadMore]);

  // Infinite scroll near "Show more" (grid / list). Arm after a beat so the first
  // paint does not load page 2 while the sentinel is still on screen.
  useEffect(() => {
    if (viewMode === "map" || !nextCursor) return;
    const node = moreSentinelRef.current;
    if (!node) return;
    let armed = false;
    const arm = window.setTimeout(() => {
      armed = true;
    }, 900);
    const observer = new IntersectionObserver(
      (entries) => {
        if (!armed) return;
        if (entries.some((entry) => entry.isIntersecting)) void loadMore();
      },
      { rootMargin: "160px 0px" },
    );
    observer.observe(node);
    return () => {
      window.clearTimeout(arm);
      observer.disconnect();
    };
  }, [viewMode, nextCursor, venues.length, loadMore]);

  const retryLoad = () => {
    setLoading(true);
    setLoadError(false);
    setReloadKey((key) => key + 1);
  };

  const cityName = (cityId: string): string | null => {
    const city = cities.find((item) => item.id === cityId);
    return city ? pickLocale(city.name, locale) : null;
  };

  // Cities with partner venues (available) plus any city still selected in the URL.
  const venueCities = useMemo(() => {
    const ids = new Set(
      cities.filter((city) => city.available || city.id === filters.city).map((city) => city.id),
    );
    for (const venue of venues) ids.add(venue.city_id);
    return Array.from(ids).map((id) => {
      const city = cities.find((item) => item.id === id);
      return { id, name: city ? pickLocale(city.name, locale) : id };
    });
  }, [cities, filters.city, venues, locale]);

  // Picked city → its name; all cities: the only one there is, else the country.
  const catalogPlace =
    (filters.city !== CATALOG_ALL_CITIES && cityName(filters.city)) ||
    (venueCities.length === 1 && cityName(venueCities[0].id)) ||
    copy.countryName;

  const toggleFavorite = (venue: Venue) => {
    const name = pickLocale(venue.name, locale);
    favorites.toggle(
      { id: venue.id, name },
      {
        added: fill(copy.toastAdded, { name }),
        removed: fill(copy.toastRemoved, { name }),
      },
    );
  };

  const moreCount = nextCursor
    ? nextPageCount(venues.length, total) || Math.min(CATALOG_PAGE_SIZE, Math.max(0, total - venues.length)) || CATALOG_PAGE_SIZE
    : 0;
  const resultIds = useMemo(() => new Set(venues.map((venue) => venue.id)), [venues]);
  const favoriteIds = useMemo(() => new Set(favorites.ids), [favorites.ids]);
  // Fit the map on the picked city (or loaded pins) so filters do not jump the camera.
  const mapArea = useMemo(() => {
    if (filters.city !== CATALOG_ALL_CITIES) {
      const city = cities.find((item) => item.id === filters.city);
      if (city?.bounds) {
        return [
          { lat: city.bounds.south, lng: city.bounds.west },
          { lat: city.bounds.north, lng: city.bounds.east },
        ];
      }
      if (city?.center) return [city.center];
    }
    return venues.map((venue) => ({ lat: venue.lat, lng: venue.lng }));
  }, [cities, filters.city, venues]);

  const clearFilters = () => {
    setSearchQuery("");
    setFilters(EMPTY_CATALOG_FILTERS);
    setSortBy("recommended");
  };

  const activeFilterLabels = [
    filters.open ? copy.filters.open_now : null,
    filters.free ? copy.filters.available : null,
    filters.topRated ? copy.filters.top_rated : null,
    ...filters.cuisines.map((id) => copy.filters[id]),
    filters.price ? priceLevelLabel(filters.price) : null,
  ].filter(Boolean);

  const cityOptions = [
    { value: CATALOG_ALL_CITIES, label: copy.allCities },
    ...venueCities.map((city) => ({ value: city.id, label: city.name })),
  ];
  const priceOptions = [
    { value: 0, label: copy.priceAny },
    ...CATALOG_PRICE_LEVELS.map((level) => ({ value: level as number, label: priceLevelLabel(level) })),
  ];
  const sortOptions = SORT_IDS.map((id) => ({ value: id, label: copy.sort[id] }));
  const sheetFilterCount = countCatalogFilters(filters, ["city", "price"]) + (sortBy !== "recommended" ? 1 : 0);
  const viewLabels: Record<CatalogView, string> = {
    grid: copy.viewGrid,
    list: copy.viewList,
    map: copy.viewMap,
  };

  const countSheetDraft = useCallback(
    async (draft: SheetDraft<SortOption>) => {
      const page = await fetchCatalogVenues(
        catalogQuery(searchQuery, { ...filters, city: draft.city, price: draft.price as CatalogPrice }, draft.sort),
      );
      return page.total;
    },
    [catalogQuery, filters, searchQuery],
  );

  const toggle = (key: "open" | "free" | "topRated") => setFilters((f) => ({ ...f, [key]: !f[key] }));

  const chips = (
    <ScrollerFade className="cat-chips" trackClassName="cat-chips-track">
      <div className="cat-chip-group" role="group" aria-label={copy.quickFiltersAria}>
        <button type="button" className="chip" aria-pressed={filters.open} onClick={() => toggle("open")}>
          {copy.filters.open_now}
        </button>
        <button type="button" className="chip" aria-pressed={filters.free} onClick={() => toggle("free")}>
          {copy.filters.available}
        </button>
        <button type="button" className="chip" aria-pressed={filters.topRated} onClick={() => toggle("topRated")}>
          {copy.filters.top_rated}
        </button>
      </div>
      <span className="cat-chip-divider" aria-hidden="true" />
      <div className="cat-chip-group" role="group" aria-label={copy.filtersAria}>
        <button
          type="button"
          className="chip"
          aria-pressed={filters.cuisines.length === 0}
          onClick={() => setFilters((f) => ({ ...f, cuisines: [] }))}
        >
          {copy.allCuisines}
        </button>
        {CATALOG_CUISINE_IDS.map((id) => (
          <button
            key={id}
            type="button"
            className="chip"
            aria-pressed={filters.cuisines.includes(id)}
            onClick={() => setFilters((f) => ({ ...f, cuisines: toggleCatalogCuisine(f.cuisines, id) }))}
          >
            {copy.filters[id]}
          </button>
        ))}
      </div>
    </ScrollerFade>
  );

  const countLine = loading
    ? copy.loadingCount
    : loadError
      ? ""
      : viewMode === "map" || !nextCursor || total <= venues.length
        ? `${copy.found} ${total} ${pluralForm(locale, total, copy.restaurants)}`
        : fill(copy.shownOf, { shown: venues.length, total });

  const renderResults = () => {
    if (loading) {
      return viewMode === "map" ? (
        <div className="cat-map-skeleton cat-skel" aria-hidden="true" />
      ) : (
        <div className={`cat-grid${viewMode === "list" ? " is-list" : ""}`} aria-hidden="true">
          {Array.from({ length: viewMode === "list" ? 4 : 6 }, (_, index) => (
            <CatalogCardSkeleton key={index} />
          ))}
        </div>
      );
    }
    if (loadError) {
      return (
        <div className="cat-empty" role="alert">
          <h3>{copy.errorTitle}</h3>
          <p>{copy.errorBody}</p>
          <div className="cat-empty-actions">
            <Button onClick={retryLoad}>{copy.errorRetry}</Button>
          </div>
        </div>
      );
    }
    if (total === 0) {
      const filtered = Boolean(searchQuery.trim()) || hasCatalogFilters(filters);
      return (
        <div className="cat-empty">
          <h3>{copy.emptyTitle}</h3>
          <p>
            {fill(copy.emptyBody, {
              query: searchQuery.trim() || activeFilterLabels.join(", ") || copy.filters.all,
            })}
          </p>
          <div className="cat-empty-actions">
            {filtered ? <Button onClick={clearFilters}>{copy.emptyReset}</Button> : null}
            <Button
              variant="secondary"
              leftIcon={<MapIcon />}
              onClick={() => {
                clearFilters();
                changeView("map");
              }}
            >
              {copy.emptyMap}
            </Button>
          </div>
        </div>
      );
    }
    if (viewMode === "map") {
      return (
        <section className="cat-map" aria-label={copy.mapAria}>
          <CatalogVenueMap
            area={mapArea}
            venueIds={resultIds}
            saved={favoriteIds}
            onQuickBook={quickBook.open}
          />
        </section>
      );
    }
    return (
      <>
        <div className={`cat-grid${viewMode === "list" ? " is-list" : ""}`}>
          {venues.map((venue) => (
            <CatalogCard
              key={venue.id}
              venue={venue}
              bookable={isCatalogVenueBookable(venue, bookableIds)}
              favorite={favorites.has(venue.id)}
              cityName={cityName(venue.city_id)}
              onToggleFavorite={toggleFavorite}
              onQuickBook={(item) => quickBook.open(item.id)}
              quickLoading={quickBook.loadingId === venue.id}
            />
          ))}
        </div>
        {moreCount > 0 ? (
          <div className="cat-more">
            <Button variant="secondary" disabled={loadingMore} onClick={() => void loadMore()}>
              {fill(copy.showMore, { count: moreCount })}
            </Button>
            <div ref={moreSentinelRef} className="cat-more-sentinel" aria-hidden="true" />
          </div>
        ) : null}
      </>
    );
  };

  return (
    <div className="catalog-page">
      <SiteHeader />

      <main className="cat-main">
        <section className="cat-hero">
          <div className="cat-hero-text">
            <p className="cat-eyebrow">{fill(copy.eyebrow, { city: catalogPlace })}</p>
            <h1 className="cat-title">{copy.title}</h1>
            <p className="cat-lead">{copy.lead}</p>
          </div>
          <div className="cat-hero-actions">
            <ButtonLink href="/discover" variant="secondary" size="md" leftIcon={<SparklesIcon />}>
              {copy.discoverShort}
            </ButtonLink>
            <ViewSwitch
              view={viewMode}
              onChange={changeView}
              labels={viewLabels}
              ariaLabel={copy.viewAria}
              className="is-desktop"
            />
          </div>
        </section>

        <section className="cat-toolbar" role="search" aria-label={copy.searchAria}>
          <div className="cat-toolbar-row">
            <label className="cat-search">
              <SearchIcon />
              <span className="sr-only">{copy.searchAria}</span>
              <input
                type="search"
                placeholder={copy.searchShort}
                value={searchQuery}
                maxLength={100}
                enterKeyHint="search"
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchQuery ? (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm btn--icon cat-search-clear"
                  onClick={() => setSearchQuery("")}
                  aria-label={copy.searchClear}
                  title={copy.searchClear}
                >
                  ✕
                </button>
              ) : null}
            </label>
            {venueCities.length > 1 || filters.city !== CATALOG_ALL_CITIES ? (
              <SelectMenu
                className="cat-select is-desktop"
                ariaLabel={copy.cityAria}
                fullWidth={false}
                value={filters.city}
                onChange={(city) => setFilters((f) => ({ ...f, city }))}
                options={cityOptions}
              />
            ) : null}
            <SelectMenu
              className="cat-select is-desktop"
              ariaLabel={copy.priceAria}
              fullWidth={false}
              value={String(filters.price)}
              onChange={(price) => setFilters((f) => ({ ...f, price: Number(price) as CatalogPrice }))}
              options={priceOptions.map((option) => ({ value: String(option.value), label: option.label }))}
            />
            <SelectMenu
              className="cat-select is-desktop"
              ariaLabel={copy.sortLabel.replace(/:$/, "")}
              fullWidth={false}
              align="end"
              value={sortBy}
              onChange={(value) => setSortBy(value as SortOption)}
              options={sortOptions}
            />
            <Button
              variant="secondary"
              className="cat-filters-btn is-phone"
              leftIcon={<FilterIcon />}
              aria-haspopup="dialog"
              onClick={() => setSheetOpen(true)}
            >
              <span>{copy.filtersButton}</span>
              {sheetFilterCount ? <span className="cat-filters-count">{sheetFilterCount}</span> : null}
            </Button>
          </div>
          <div className="cat-toolbar-row is-chips">{chips}</div>
        </section>

        <div className="cat-count-row">
          <p className="cat-count" aria-live="polite">
            {countLine}
          </p>
          <ViewSwitch
            view={viewMode}
            onChange={changeView}
            labels={viewLabels}
            ariaLabel={copy.viewAria}
            className="is-phone"
          />
        </div>

        {renderResults()}
      </main>

      {quickBook.popup}

      <CatalogFilterSheet<SortOption>
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        initial={{ city: filters.city, price: filters.price, sort: sortBy }}
        defaults={{ city: CATALOG_ALL_CITIES, price: 0, sort: "recommended" }}
        cities={cityOptions}
        prices={priceOptions}
        sorts={sortOptions}
        countFor={countSheetDraft}
        onApply={(draft) => {
          setFilters((f) => ({ ...f, city: draft.city, price: draft.price as CatalogPrice }));
          setSortBy(draft.sort);
        }}
        copy={{
          title: copy.sheetTitle,
          city: copy.sheetCity,
          price: copy.sheetPrice,
          sort: copy.sheetSort,
          reset: copy.sheetReset,
          apply: copy.sheetApply,
        }}
      />

      <SiteFooter />
    </div>
  );
}

export default function VenuesCatalogPage() {
  usePageTitle("venues");
  return (
    <Suspense
      fallback={
        <div className="catalog-page">
          <SiteHeader />
          <main className="cat-main">
            <div className="cat-grid" aria-hidden="true">
              {Array.from({ length: 6 }, (_, index) => (
                <CatalogCardSkeleton key={index} />
              ))}
            </div>
          </main>
          <SiteFooter />
        </div>
      }
    >
      <VenuesCatalogContent />
    </Suspense>
  );
}
