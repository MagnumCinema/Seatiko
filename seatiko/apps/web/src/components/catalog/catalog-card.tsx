"use client";

import Link from "next/link";
import { useState } from "react";
import { ButtonLink, IconButton } from "@/components/ui/button";
import { HeartIcon, MapPinIcon } from "@/components/venue-icons";
import { useLocale } from "@/components/locale-provider";
import { useCurrency } from "@/components/currency-provider";
import { getSiteCopy } from "@/lib/site-copy";
import { formatBudgetAmount } from "@/lib/discover-preferences";
import { venueBookingHref } from "@/lib/booking-link";
import { mediaUrl, pickLocale, priceLevelLabel, type Venue } from "@/lib/api";

function fill(template: string, params: Record<string, string | number>): string {
  return Object.entries(params).reduce(
    (text, [key, value]) => text.split(`{${key}}`).join(String(value)),
    template,
  );
}

function ArrowIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

type CatalogCardProps = {
  venue: Venue;
  bookable: boolean;
  favorite: boolean;
  cityName: string | null;
  onToggleFavorite: (venue: Venue) => void;
};

/**
 * One venue: photo with a single status pill and the heart, then name + rating, one meta
 * line (open · price · cuisines), and address + one small action. The whole card opens
 * the venue page; the heart and the action stay their own buttons.
 */
export function CatalogCard({ venue, bookable, favorite, cityName, onToggleFavorite }: CatalogCardProps) {
  const { locale, t } = useLocale();
  const { currency } = useCurrency();
  const site = getSiteCopy(locale);
  const copy = site.catalog;
  const cuisineLabels: Record<string, string> = copy.cuisines;
  const [photoBroken, setPhotoBroken] = useState(false);

  const name = pickLocale(venue.name, locale);
  const address = pickLocale(venue.address, locale) || cityName;
  const photo = mediaUrl(venue.image_url || venue.photo_urls?.[0] || "");
  const free = bookable ? venue.free_tables : 0;
  const pill = !bookable
    ? { tone: "soon", text: t("venue.booking_soon_badge") }
    : free > 0
      ? { tone: "free", text: fill(copy.freeShort, { count: free }) }
      : { tone: "full", text: copy.noFree };
  const cuisines = (venue.cuisine ?? []).slice(0, 2).map((code) => cuisineLabels[code] ?? code);
  const price = `${priceLevelLabel(venue.price_level)} (~${formatBudgetAmount(venue.average_check, currency)} ${site.discover.budgetCurrencies[currency]})`;
  const href = `/venues/${venue.id}`;

  return (
    <article className="cat-card" data-venue-id={venue.id} data-bookable={bookable ? "true" : "false"}>
      <div className="cat-card-media">
        {photo && !photoBroken ? (
          // eslint-disable-next-line @next/next/no-img-element -- remote venue photos from API / Places proxy
          <img src={photo} alt="" loading="lazy" className="cat-card-img" onError={() => setPhotoBroken(true)} />
        ) : (
          <div className="cat-card-img is-fallback" aria-hidden="true">
            <span>{name.trim().charAt(0).toUpperCase()}</span>
          </div>
        )}
        <span className={`cat-pill is-${pill.tone}`}>
          {pill.tone === "soon" ? null : <i aria-hidden="true" />}
          {pill.text}
        </span>
        <IconButton
          variant="secondary"
          size="sm"
          className={`cat-fav${favorite ? " is-on" : ""}`}
          label={favorite ? copy.favRemove : copy.favAdd}
          aria-pressed={favorite}
          icon={<HeartIcon filled={favorite} />}
          onClick={() => onToggleFavorite(venue)}
        />
      </div>

      <div className="cat-card-body">
        <div className="cat-card-head">
          <h2 className="cat-card-title">
            <Link href={href} className="cat-card-link">
              {name}
            </Link>
          </h2>
          {venue.rating > 0 ? (
            <span className="cat-card-rating" aria-label={`${venue.rating.toFixed(1)} / 5`}>
              <span aria-hidden="true">★</span> {venue.rating.toFixed(1)}
            </span>
          ) : null}
        </div>

        <p className="cat-card-meta">
          <span className={venue.open_now ? "is-open" : "is-closed"}>
            {venue.open_now ? copy.open : copy.closed}
          </span>
          {/* Phone list: the photo is small, so the table count moves into this line. */}
          <span className={`cat-card-meta-free is-${pill.tone}`}>{pill.text}</span>
          {/* Price before cuisines: long cuisine names may be cut, the check never is. */}
          <span className="cat-card-price">{price}</span>
          {cuisines.map((label) => (
            <span key={label}>{label}</span>
          ))}
        </p>

        <div className="cat-card-foot">
          {address ? (
            <span className="cat-card-addr">
              <MapPinIcon />
              <span>{address}</span>
            </span>
          ) : (
            <span />
          )}
          {bookable ? (
            <ButtonLink href={venueBookingHref(venue.id)} size="sm" className="cat-card-cta" rightIcon={<ArrowIcon />}>
              {copy.bookShort}
            </ButtonLink>
          ) : (
            <ButtonLink href={href} variant="secondary" size="sm" className="cat-card-cta">
              {copy.details}
            </ButtonLink>
          )}
        </div>
      </div>
    </article>
  );
}

/** Placeholder in the card's shape while the catalog loads (grid or list). */
export function CatalogCardSkeleton() {
  return (
    <div className="cat-card is-skeleton" aria-hidden="true">
      <div className="cat-card-media">
        <span className="cat-skel cat-skel-photo" />
      </div>
      <div className="cat-card-body">
        <span className="cat-skel cat-skel-title" />
        <span className="cat-skel cat-skel-meta" />
        <span className="cat-skel cat-skel-foot" />
      </div>
    </div>
  );
}
