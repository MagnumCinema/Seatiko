"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocale } from "@/components/locale-provider";
import { ButtonLink } from "@/components/ui/button";
import {
  fetchCities,
  fetchReservations,
  fetchVenues,
  listEventInquiries,
  pickLocale,
  type City,
  type EventInquiry,
  type User,
  type Venue,
} from "@/lib/api";
import { getAccountCopy } from "@/lib/account-copy";
import { splitBookings, type GuestReservation } from "@/lib/account-bookings";
import { useVenueFavorites } from "@/lib/use-venue-favorites";
import { AccountBookings } from "@/components/account/account-bookings";
import { AccountProfile, initialsOf, useAvatar } from "@/components/account/account-profile";
import { AccountDiet, AccountFavorites, AccountSettings } from "@/components/account/account-tabs";
import { CalendarIcon, CameraIcon, HeartIcon, SaladIcon, SettingsIcon, UserIcon } from "@/components/account/account-icons";

export type GuestProfileProps = {
  user: User;
  onUserUpdated: (user: User) => void;
  onLogout: () => void;
};

type ProfileTab = "bookings" | "personal" | "diet" | "favorites" | "settings";
const TABS: ProfileTab[] = ["bookings", "personal", "diet", "favorites", "settings"];

function readTab(): ProfileTab {
  if (typeof window === "undefined") return "bookings";
  const tab = new URLSearchParams(window.location.search).get("tab") as ProfileTab | null;
  return tab && TABS.includes(tab) ? tab : "bookings";
}

/** Signed-in guest profile (/account): bookings, profile, diet, favorites and settings. */
export function GuestProfile({ user, onUserUpdated, onLogout }: GuestProfileProps) {
  const { locale } = useLocale();
  const copy = getAccountCopy(locale);
  const [tab, setTab] = useState<ProfileTab>(readTab);
  const [reservations, setReservations] = useState<GuestReservation[]>([]);
  const [inquiries, setInquiries] = useState<EventInquiry[]>([]);
  const [venues, setVenues] = useState<Map<string, Venue>>(new Map());
  const [cities, setCities] = useState<City[]>([]);
  const [bookingsState, setBookingsState] = useState<"loading" | "ready" | "failed">("loading");
  const [venuesLoading, setVenuesLoading] = useState(true);
  const [focusId] = useState(() =>
    typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("reservation"),
  );
  const favorites = useVenueFavorites(onUserUpdated);
  const avatar = useAvatar(user, onUserUpdated);
  const userId = user.id;

  const loadFavorites = favorites.load;
  useEffect(() => {
    loadFavorites(user);
    // Only when the account changes: later updates come back through the hook itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, loadFavorites]);

  const loadBookings = useCallback(() => {
    let alive = true;
    Promise.all([fetchReservations(), listEventInquiries().catch(() => [] as EventInquiry[])])
      .then(([list, inq]) => {
        if (!alive) return;
        setReservations(list);
        setInquiries(inq);
        setBookingsState("ready");
      })
      .catch(() => alive && setBookingsState("failed"));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => loadBookings(), [loadBookings, userId]);

  function retryBookings() {
    setBookingsState("loading");
    loadBookings();
  }

  // Venues of every city: names, addresses and hours for bookings and favorites.
  useEffect(() => {
    let alive = true;
    fetchCities()
      .catch(() => [] as City[])
      .then(async (list) => {
        const ids = list.length ? list.map((c) => c.id) : ["city-balti"];
        const lists = await Promise.all(ids.map((id) => fetchVenues(id).catch(() => [] as Venue[])));
        if (!alive) return;
        setCities(list);
        setVenues(new Map(lists.flat().map((v) => [v.id, v])));
      })
      .finally(() => alive && setVenuesLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  // Scroll to a booking opened from a notification (?reservation=…).
  useEffect(() => {
    if (!focusId || bookingsState !== "ready") return;
    document.getElementById(`reservation-${focusId}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focusId, bookingsState]);

  function openTab(next: ProfileTab) {
    setTab(next);
    try {
      const url = new URL(window.location.href);
      if (next === "bookings") url.searchParams.delete("tab");
      else url.searchParams.set("tab", next);
      url.searchParams.delete("reservation");
      window.history.replaceState(null, "", url);
    } catch {
      /* the tab still switches */
    }
  }

  const upcomingCount = useMemo(() => splitBookings(reservations).upcoming.length, [reservations]);
  const cityName = (cityId: string) => pickLocale(cities.find((c) => c.id === cityId)?.name, locale) || null;
  const name =
    `${user.first_name ?? ""} ${user.last_name ?? ""}`.trim() || (user.display_name ?? "").trim() || user.email;

  const tabs: { id: ProfileTab; label: string; icon: React.ReactNode; count?: number }[] = [
    { id: "bookings", label: copy.tabBookings, icon: <CalendarIcon />, count: upcomingCount },
    { id: "personal", label: copy.tabPersonal, icon: <UserIcon /> },
    { id: "diet", label: copy.tabDiet, icon: <SaladIcon />, count: (user.diet_preferences ?? []).length },
    { id: "favorites", label: copy.tabFavorites, icon: <HeartIcon />, count: favorites.ids.length },
    { id: "settings", label: copy.tabSettings, icon: <SettingsIcon /> },
  ];

  const roleBanner =
    user.role === "restaurant"
      ? { notice: copy.ownerNotice, hint: copy.ownerHint, href: "/cabinet", cta: copy.goToCabinet }
      : user.role === "staff"
        ? { notice: copy.staffNotice, hint: copy.staffHint, href: "/staff", cta: copy.goToStaff }
        : user.role === "admin"
          ? { notice: copy.adminNotice, hint: copy.adminHint, href: "/admin", cta: copy.goToAdmin }
          : null;
  const roleLabel =
    user.role === "restaurant"
      ? copy.roleRestaurant
      : user.role === "staff"
        ? copy.roleStaff
        : user.role === "admin"
          ? copy.roleAdmin
          : copy.roleGuest;

  return (
    <div className="guest-profile guest-profile-page">
      {roleBanner ? (
        <div className="guest-owner-role-banner acc-role-banner" role="note">
          <div className="guest-role-banner-info">
            <h4>{roleBanner.notice}</h4>
            <p>{roleBanner.hint}</p>
          </div>
          <ButtonLink href={roleBanner.href} variant="primary" size="sm">
            {roleBanner.cta}
          </ButtonLink>
        </div>
      ) : null}

      <section className="guest-hero-card acc-hero">
        <div className="guest-hero-top">
          <div className="guest-avatar-wrap">
            {avatar.input}
            <button
              type="button"
              className="guest-avatar-circle guest-avatar-interactive"
              onClick={avatar.pick}
              disabled={avatar.busy}
              title={copy.changeAvatar}
              aria-label={copy.changeAvatar}
            >
              {avatar.url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={avatar.url} alt="" className="guest-avatar-img" />
              ) : (
                initialsOf(user)
              )}
              <span className="guest-avatar-hover-overlay">
                <CameraIcon />
              </span>
            </button>
          </div>
          <div className="guest-hero-info">
            <div className="guest-hero-badge-row">
              <span className="guest-role-badge">{roleLabel}</span>
            </div>
            <h1 className="guest-hero-name">{name}</h1>
            {user.email ? <p className="guest-hero-contact">{user.email}</p> : null}
          </div>
        </div>
      </section>

      <nav className="seg guest-nav-tabs acc-tabs" aria-label={copy.tabsLabel}>
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-current={tab === item.id ? "page" : undefined}
            className={`seg-item guest-nav-tab${tab === item.id ? " is-active" : ""}`}
            onClick={() => openTab(item.id)}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.count ? <span className="guest-tab-count">{item.count}</span> : null}
          </button>
        ))}
      </nav>

      <div className="guest-tab-content">
        {tab === "bookings" ? (
          <AccountBookings
            // Remount once loaded so a ?reservation= link opens the right sub-tab.
            key={bookingsState}
            reservations={reservations}
            setReservations={setReservations}
            inquiries={inquiries}
            venues={venues}
            loading={bookingsState === "loading"}
            failed={bookingsState === "failed"}
            onRetry={retryBookings}
            focusId={focusId}
          />
        ) : null}
        {tab === "personal" ? <AccountProfile user={user} onUserUpdated={onUserUpdated} /> : null}
        {tab === "diet" ? <AccountDiet user={user} onUserUpdated={onUserUpdated} /> : null}
        {tab === "favorites" ? (
          <AccountFavorites
            ids={favorites.ids}
            venues={venues}
            loading={venuesLoading}
            cityName={cityName}
            onToggle={favorites.toggle}
          />
        ) : null}
        {tab === "settings" ? <AccountSettings user={user} onUserUpdated={onUserUpdated} onLogout={onLogout} /> : null}
      </div>
    </div>
  );
}
