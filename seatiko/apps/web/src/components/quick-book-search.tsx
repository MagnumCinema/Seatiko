"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  fetchAvailability,
  fetchTables,
  fetchVenues,
  pickLocale,
  type ApiVenueAvailability,
  type Table,
  type Venue,
} from "@/lib/api";
import { addLocalDays, startOfLocalDay } from "@/lib/booking-slots";
import { venueBookingHref } from "@/lib/booking-link";
import { matchesVenueQuery } from "@/lib/venue-filters";
import {
  effectiveTime,
  emptyKind,
  partitionQuickBookResults,
  upcomingTimes,
} from "@/lib/quick-book-partition";
import { fromApiAvailability } from "@/lib/venue-availability";
import { getSiteCopy } from "@/lib/site-copy";
import { BookingPopup } from "@/components/booking-popup";
import { QuickBookEmpty } from "@/components/quick-book-empty";
import { QuickBookFilters } from "@/components/quick-book-filters";
import { QuickBookFind } from "@/components/quick-book-find";
import { QuickBookResultCard } from "@/components/quick-book-result-card";
import { useLocale } from "@/components/locale-provider";
import { useToast } from "@/components/ui/toast-provider";

const CITY_ID = "city-balti";
const DAYS_AHEAD = 7;
const MAX_GUESTS = 20;
const DURATIONS = [60, 90, 120, 180];
/** Fallback when the API has not yet returned the city's day_window. */
const DEFAULT_TIME_OPTIONS = Array.from({ length: 27 }, (_, i) => {
  const min = 10 * 60 + i * 30;
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
});
function timeOptionsFromWindow(openMin: number, closeMin: number): string[] {
  const start = Math.ceil(openMin / 30) * 30;
  const end = Math.floor(Math.min(closeMin, 24 * 60) / 30) * 30;
  const out: string[] = [];
  for (let min = start; min <= end; min += 30) {
    out.push(`${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`);
  }
  return out.length ? out : DEFAULT_TIME_OPTIONS;
}
const REFRESH_MS = 60_000;

type Query = { guests: number; day: number; time: string; duration: number; text: string };
type PopupState = { venue: Venue; tables: Table[]; time: string | null; durationMin: number; nonce: number };

function readQuery(p: Pick<URLSearchParams, "get">, times: string[] = DEFAULT_TIME_OPTIONS): Query {
  const fallback: Query = { guests: 2, day: 0, time: "asap", duration: 90, text: "" };
  const guests = Number(p.get("guests"));
  const day = Number(p.get("day"));
  const duration = Number(p.get("duration"));
  const time = p.get("time") ?? "";
  return {
    guests: Number.isInteger(guests) && guests >= 1 && guests <= MAX_GUESTS ? guests : fallback.guests,
    day: Number.isInteger(day) && day >= 0 && day < DAYS_AHEAD ? day : fallback.day,
    time: times.includes(time) || time === "asap" ? (time || fallback.time) : fallback.time,
    duration: DURATIONS.includes(duration) ? duration : fallback.duration,
    text: (p.get("q") ?? "").slice(0, 80),
  };
}

function writeQuery(q: Query) {
  const url = new URL(window.location.href);
  url.searchParams.set("guests", String(q.guests));
  url.searchParams.set("day", String(q.day));
  url.searchParams.set("time", q.time);
  url.searchParams.set("duration", String(q.duration));
  if (q.text.trim()) url.searchParams.set("q", q.text);
  else url.searchParams.delete("q");
  window.history.replaceState(null, "", `${url.pathname}?${url.searchParams.toString()}`);
}

/** /book — "where is a table free for N guests at this time?" across all venues. */
export function QuickBookSearch() {
  const { locale, t } = useLocale();
  const toast = useToast();
  const cuisineLabels: Record<string, string> = getSiteCopy(locale).catalog.cuisines;
  const searchParams = useSearchParams();
  const [query, setQuery] = useState<Query>(() => readQuery(searchParams));
  const [now, setNow] = useState(() => new Date());
  // null until the first answer; a failed background refresh keeps the last good list.
  const [venues, setVenues] = useState<Venue[] | null>(null);
  const [venuesFailed, setVenuesFailed] = useState(false);
  const [found, setFound] = useState<ApiVenueAvailability[]>([]);
  /** Search the current `found` answers, and the search whose request failed. */
  const [foundKey, setFoundKey] = useState<string | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [dayWindow, setDayWindow] = useState<{ open_min: number; close_min: number } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [popup, setPopup] = useState<PopupState | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const tablesCache = useRef<Record<string, Table[]>>({});

  useEffect(() => {
    let alive = true;
    fetchVenues(CITY_ID)
      .then((list) => {
        if (!alive) return;
        setVenues(list);
        setVenuesFailed(false);
      })
      .catch(() => {
        if (alive) setVenuesFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [reloadKey]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
      setReloadKey((key) => key + 1);
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, []);

  function update(patch: Partial<Query>) {
    const next = { ...query, ...patch };
    setQuery(next);
    writeQuery(next);
  }

  const dayTimes = useMemo(
    () => (dayWindow ? timeOptionsFromWindow(dayWindow.open_min, dayWindow.close_min) : DEFAULT_TIME_OPTIONS),
    [dayWindow],
  );
  const timeOptions = useMemo(() => upcomingTimes(dayTimes, query.day, now), [dayTimes, query.day, now]);
  const time = effectiveTime(query.time, timeOptions);
  const searchDay = useMemo(() => addLocalDays(startOfLocalDay(now), query.day), [now, query.day]);
  const target = useMemo(() => {
    if (time === "asap") return null;
    const [h, m] = time.split(":").map(Number);
    return new Date(searchDay.getFullYear(), searchDay.getMonth(), searchDay.getDate(), h, m);
  }, [searchDay, time]);

  const date = `${searchDay.getFullYear()}-${String(searchDay.getMonth() + 1).padStart(2, "0")}-${String(searchDay.getDate()).padStart(2, "0")}`;
  const targetMs = target ? target.getTime() : null;
  const searchKey = `${date}|${targetMs ?? "asap"}|${query.guests}|${query.duration}`;

  // One server call answers the whole search (GET /availability); refetched when the query changes.
  useEffect(() => {
    const controller = new AbortController();
    const at = targetMs === null ? null : new Date(targetMs);
    fetchAvailability(
      { cityId: CITY_ID, at, date, guests: query.guests, durationMin: query.duration },
      controller.signal,
    )
      .then((res) => {
        setFound(res.venues ?? []);
        if (res.day_window) setDayWindow(res.day_window);
        setFoundKey(searchKey);
        setFailedKey(null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        console.error(err);
        setFailedKey(searchKey);
      });
    return () => controller.abort();
  }, [searchKey, date, targetMs, query.guests, query.duration, reloadKey]);

  // A failed refresh of the search already on screen keeps it; a failed new search is an error.
  const failed = (venuesFailed && venues === null) || (failedKey === searchKey && foundKey !== searchKey);
  const loading = !failed && (venues === null || (foundKey === null && failedKey === null));
  const updating = !loading && !failed && foundKey !== searchKey;

  const results = useMemo(() => {
    const byId = new Map((venues ?? []).map((venue) => [venue.id, venue]));
    return found.flatMap((api, index) => {
      const fromList = byId.get(api.venue_id);
      // Prefer the list, else the card fields embedded in /availability.
      const venue =
        fromList ??
        (api.name
          ? ({
              id: api.venue_id,
              city_id: "city-balti",
              name: api.name,
              description: { ru: "", en: "", ro: "" },
              cuisine: api.cuisine ?? [],
              rating: api.rating ?? 0,
              review_count: 0,
              price_level: api.price_level ?? 0,
              address: api.address ?? { ru: "", en: "", ro: "" },
              lat: 0,
              lng: 0,
              average_check: api.average_check ?? 0,
              open_now: api.open_now ?? false,
              free_tables: api.free_tables ?? 0,
              table_count: 0,
              bookable: api.bookable ?? true,
              booking_disabled_reason: undefined,
              image_url: api.image_url ?? "",
              photo_urls: api.photo_urls ?? [],
              hours_text: api.hours_text,
            } as Venue)
          : null);
      if (!venue) return [];
      return [{ venue, ...fromApiAvailability(api, target), rank: index }];
    });
  }, [venues, found, target]);

  function showPopup(venue: Venue, tables: Table[], next: Pick<PopupState, "time" | "durationMin">) {
    if (tables.length === 0) {
      toast.show({ message: t("venue.booking_soon_title") });
      return;
    }
    setPopup((prev) => ({ venue, tables, ...next, nonce: (prev?.nonce ?? 0) + 1 }));
  }

  function openPopup(venue: Venue, next: Pick<PopupState, "time" | "durationMin">) {
    const cached = tablesCache.current[venue.id];
    if (cached) {
      showPopup(venue, cached, next);
      return;
    }
    if (openingId) return;
    setOpeningId(venue.id);
    fetchTables(venue.id)
      .then((tables) => {
        tablesCache.current[venue.id] = tables;
        showPopup(venue, tables, next);
      })
      .catch(() => toast.show({ message: t("common.error"), tone: "error" }))
      .finally(() => setOpeningId(null));
  }

  function retry() {
    setVenuesFailed(false);
    setFailedKey(null);
    setNow(new Date());
    setReloadKey((k) => k + 1);
  }

  const searching = query.text.trim().length > 0;
  const textMatchIds = searching
    ? new Set(
        results.filter((r) => matchesVenueQuery(r.venue, query.text)).map((r) => r.venue.id),
      )
    : undefined;
  const { matched, available, unavailable, tooSmall, cards } = partitionQuickBookResults({
    results,
    searching,
    queryText: query.text,
    textMatchIds,
  });
  const kind = emptyKind({
    loading,
    failed,
    searching,
    matchedCount: matched.length,
    availableCount: available.length,
    tooSmallCount: tooSmall.length,
    resultsCount: results.length,
  });

  const clock = (d: Date) => d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  const dayLabel = (offset: number) => {
    if (offset === 0) return t("res.today");
    if (offset === 1) return t("res.tomorrow");
    return addLocalDays(startOfLocalDay(now), offset).toLocaleDateString(locale, {
      weekday: "short",
      day: "numeric",
    });
  };
  const durationLabel = (min: number) =>
    t("res.duration_hours", { h: (min / 60).toLocaleString(locale, { maximumFractionDigits: 1 }) });
  const summary = t("qb.summary", {
    guests: query.guests,
    day: dayLabel(query.day).toLowerCase(),
    time: target ? clock(target) : t("qb.time_asap").toLowerCase(),
    duration: durationLabel(query.duration),
  });

  return (
    <div className="venue-page-wrap qb">
      <header className="qb-hero">
        <p className="venue-page-kicker">{t("qb.kicker")}</p>
        <h1>{t("qb.title")}</h1>
        <p className="qb-lead">{t("qb.lead")}</p>
      </header>

      <QuickBookFind value={query.text} onChange={(text) => update({ text })} />

      <QuickBookFilters
        guests={query.guests}
        day={query.day}
        time={time}
        duration={query.duration}
        maxGuests={MAX_GUESTS}
        daysAhead={DAYS_AHEAD}
        durations={DURATIONS}
        timeOptions={timeOptions}
        dayLabel={dayLabel}
        durationLabel={durationLabel}
        clock={clock}
        onChange={(patch) => update(patch)}
      />

      <div className="qb-results-head">
        <div>
          <h2>
            {loading
              ? t("qb.searching")
              : failed
                ? t("qb.error_title")
                : searching
                  ? matched.length
                    ? t("qb.found_text", { count: matched.length, text: query.text.trim() })
                    : t("qb.nothing_text", { text: query.text.trim() })
                  : available.length
                    ? t("qb.found", { count: available.length })
                    : kind === "too-small-all"
                      ? t("qb.card_small", { guests: query.guests })
                      : t("qb.none_title")}
          </h2>
          <p>{summary}</p>
        </div>
        <Link href="/venues" className="btn btn--link qb-catalog-link">
          {t("qb.catalog_link")} →
        </Link>
      </div>

      {loading ? (
        <div className="qb-grid" aria-hidden="true">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="qb-card qb-card-skeleton" />
          ))}
        </div>
      ) : (
        <div className={`qb-results${updating ? " is-updating" : ""}`} aria-busy={updating || undefined}>
          <QuickBookEmpty
            kind={kind}
            failed={failed}
            guests={query.guests}
            timeIsAsap={time === "asap"}
            canNextDay={query.day < DAYS_AHEAD - 1}
            onRetry={retry}
            onClearSearch={() => update({ text: "" })}
            onTryAsap={() => update({ time: "asap" })}
            onTryNextDay={() => update({ day: query.day + 1 })}
          />

          {!failed && cards.length ? (
            <div className="qb-grid">
              {cards.map((row) => (
                <QuickBookResultCard
                  key={row.venue.id}
                  venue={row.venue}
                  availability={row.availability}
                  laterToday={row.laterToday}
                  guests={query.guests}
                  durationMin={query.duration}
                  dayLabel={dayLabel(query.day)}
                  target={target}
                  cuisineLabels={cuisineLabels}
                  opening={openingId === row.venue.id}
                  onPickSlot={(slotTime, durationMin) => openPopup(row.venue, { time: slotTime, durationMin })}
                  onPickOtherDay={(durationMin) => openPopup(row.venue, { time: null, durationMin })}
                />
              ))}
            </div>
          ) : null}

          {!failed && !searching && (unavailable.length || tooSmall.length) ? (
            <details className="qb-others" open={kind === "too-small-all"}>
              <summary>{t("qb.others", { count: unavailable.length + tooSmall.length })}</summary>
              <ul>
                {unavailable.map(({ venue }) => (
                  <li key={venue.id}>
                    <Link href={`/venues/${venue.id}`}>{pickLocale(venue.name, locale)}</Link>
                    <span>{t("qb.other_busy")}</span>
                  </li>
                ))}
                {tooSmall.map(({ venue }) => (
                  <li key={venue.id}>
                    <Link href={`/venues/${venue.id}`}>{pickLocale(venue.name, locale)}</Link>
                    <span>
                      {t("qb.other_small", { guests: query.guests })}{" "}
                      <Link href={venueBookingHref(venue.id, { intent: "event" })}>{t("qb.other_event")}</Link>
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      )}

      {popup ? (
        <BookingPopup
          key={`${popup.venue.id}-${popup.nonce}`}
          venue={popup.venue}
          table={null}
          tables={popup.tables}
          open
          onClose={() => setPopup(null)}
          onBooked={() => setReloadKey((key) => key + 1)}
          initialGuests={query.guests}
          initialTime={popup.time}
          initialDurationMin={popup.durationMin}
        />
      ) : null}
    </div>
  );
}
