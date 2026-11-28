"use client";

import Link from "next/link";
import { useState } from "react";
import { Button, ButtonLink, IconButton } from "@/components/ui/button";
import { BoltIcon, HeartIcon, MapPinIcon } from "@/components/venue-icons";
import { useLocale } from "@/components/locale-provider";
import { useCurrency } from "@/components/currency-provider";
import { getSiteCopy } from "@/lib/site-copy";
import { formatBudgetAmount } from "@/lib/discover-preferences";
import { mediaUrl, pickLocale, priceLevelLabel, type Venue } from "@/lib/api";

function fill(template: string, params: Record<string, string | number>): string {
  return Object.entries(params).reduce(
    (text, [key, value]) => text.split(`{${key}}`).join(String(value)),
    template,
  );
}

type CatalogCardProps = {
  venue: Venue;
  bookable: boolean;
  favorite: boolean;
  cityName: string | null;
  onToggleFavorite: (venue: Venue) => void;
  /** Opens the quick-booking popup for this venue (only offered when it is bookable). */
  onQuickBook: (venue: Venue) => void;
  /** The venue and its tables are loading for the popup. */
  quickLoading?: boolean;
};

/**
 * One venue: photo with a single status pill and the heart, then name + rating, one meta
 * line (open · price · cuisines) and the address, and two actions: "Quick booking" (the
 * booking popup, right here) and "Details" (the venue page). Without online booking the
 * first slot says "Online booking soon". The whole card opens the venue page too; the
 * heart and the actions are their own buttons above that link.
 */
export function CatalogCard({
  venue,
  bookable,
  favorite,
  cityName,
  onToggleFavorite,
  onQuickBook,
  quickLoading = false,
}: CatalogCardProps) {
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

        {address ? (
          <p className="cat-card-addr">
            <MapPinIcon />
            <span>{address}</span>
          </p>
        ) : null}
      </div>

      <div className="cat-card-actions">
        {bookable ? (
          <Button
            size="sm"
            className="cat-card-quick"
            leftIcon={<BoltIcon />}
            loading={quickLoading}
            aria-haspopup="dialog"
            onClick={(event) => {
              event.stopPropagation();
              onQuickBook(venue);
            }}
          >
            {t("venue.quick_book")}
          </Button>
        ) : (
          <span className="cat-card-soon" title={t("venue.booking_soon_badge")}>
            {copy.bookingSoonShort}
          </span>
        )}
        <ButtonLink
          href={href}
          variant="secondary"
          size="sm"
          className="cat-card-more"
          onClick={(event) => event.stopPropagation()}
        >
          {copy.details}
        </ButtonLink>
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
        <span className="cat-skel cat-skel-addr" />
      </div>
      <div className="cat-card-actions">
        <span className="cat-skel cat-skel-btn" />
        <span className="cat-skel cat-skel-btn" />
      </div>
    </div>
  );
}
