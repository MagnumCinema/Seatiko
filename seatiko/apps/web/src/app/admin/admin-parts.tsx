"use client";

import { useEffect, useId } from "react";
import { ModalBody, ModalHeader, ModalShell } from "@/components/ui/modal-shell";
import {
  DAY_MS,
  formatMoney,
  requestAgeMs,
  slaLevel,
  type AppFilter,
} from "@/lib/admin-console";
import { googleMapCoordinates } from "@/lib/google-map";
import { mediaUrl, pickLocale, type VenueApplication } from "@/lib/api";
import { getSiteCopy } from "@/lib/site-copy";

type AdminCopy = ReturnType<typeof getSiteCopy>["admin"];
type Locale = "ru" | "en" | "ro";

export function SlaBadge({
  iso,
  now,
  copy,
}: {
  iso?: string | null;
  now: number;
  copy: { age: string; ageHours: string; slaWarn: string; slaDanger: string };
}) {
  const ageMs = requestAgeMs(iso, now);
  const level = slaLevel(ageMs);
  if (ageMs === null || !level || level === "ok") return null;
  const days = Math.floor(ageMs / DAY_MS);
  const hours = Math.max(1, Math.floor(ageMs / (60 * 60 * 1000)));
  const label =
    days >= 1
      ? copy.age.replace("{days}", String(days))
      : copy.ageHours.replace("{hours}", String(hours));
  const title = level === "danger" ? copy.slaDanger : copy.slaWarn;
  return (
    <span className={`ad-sla ad-sla--${level}`} title={title}>
      {label}
    </span>
  );
}

export function RejectPresets({
  presets,
  onPick,
}: {
  presets: readonly string[];
  onPick: (value: string) => void;
}) {
  if (!presets.length) return null;
  return (
    <div className="ad-reject-presets" role="group">
      {presets.map((preset) => (
        <button key={preset} type="button" className="ad-preset-chip" onClick={() => onPick(preset)}>
          {preset}
        </button>
      ))}
    </div>
  );
}

export function PhotoLightbox({
  urls,
  index,
  title,
  closeLabel,
  onClose,
  onIndex,
}: {
  urls: string[];
  index: number;
  title: string;
  closeLabel: string;
  onClose: () => void;
  onIndex: (next: number) => void;
}) {
  const open = index >= 0 && index < urls.length;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") onIndex((index + 1) % urls.length);
      if (e.key === "ArrowLeft") onIndex((index - 1 + urls.length) % urls.length);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, index, urls.length, onClose, onIndex]);

  if (!open) return null;
  const src = mediaUrl(urls[index]);
  return (
    <div className="ad-lightbox" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" className="ad-lightbox-backdrop" aria-label={closeLabel} onClick={onClose} />
      {/* eslint-disable-next-line @next/next/no-img-element -- venue photos from storage */}
      <img className="ad-lightbox-img" src={src} alt="" />
      <div className="ad-lightbox-bar">
        <span>
          {index + 1}/{urls.length}
        </span>
        <button type="button" className="btn btn--secondary btn--sm" onClick={onClose}>
          {closeLabel}
        </button>
      </div>
      {urls.length > 1 && (
        <>
          <button
            type="button"
            className="ad-lightbox-nav ad-lightbox-nav--prev"
            aria-label="←"
            onClick={() => onIndex((index - 1 + urls.length) % urls.length)}
          >
            ‹
          </button>
          <button
            type="button"
            className="ad-lightbox-nav ad-lightbox-nav--next"
            aria-label="→"
            onClick={() => onIndex((index + 1) % urls.length)}
          >
            ›
          </button>
        </>
      )}
    </div>
  );
}

export function ApplicationDetailModal({
  app,
  locale,
  intl,
  copy,
  ownerName,
  onClose,
  onLightbox,
}: {
  app: VenueApplication | null;
  locale: Locale;
  intl: string;
  copy: AdminCopy;
  ownerName: string;
  onClose: () => void;
  onLightbox: (index: number) => void;
}) {
  const titleId = useId();
  const open = Boolean(app);
  if (!app) return null;
  const description = pickLocale(app.description, locale) || pickLocale(app.description, "ru");
  const address = pickLocale(app.address, locale) || pickLocale(app.address, "ru");
  const name = pickLocale(app.name, locale) || pickLocale(app.name, "ru");
  const photos = app.photo_urls ?? [];
  return (
    <ModalShell open={open} onClose={onClose} size="lg" labelledBy={titleId} className="ad-app-detail">
      <ModalHeader title={copy.moderation.detailTitle} titleId={titleId} onClose={onClose} />
      <ModalBody>
        <div className="ad-detail-grid">
          <div>
            <h3>{name || "—"}</h3>
            {ownerName && <p className="ad-muted">{ownerName}</p>}
            {address && <p className="ad-muted">{address}</p>}
            {app.lat && app.lng ? (
              <a href={googleMapCoordinates({ lat: app.lat, lng: app.lng })} target="_blank" rel="noreferrer">
                {copy.moderation.mapCheck}
              </a>
            ) : null}
          </div>
          <dl className="ad-history-kv">
            <div>
              <dt>{copy.moderation.status}</dt>
              <dd>{copy.statuses[app.status as keyof typeof copy.statuses] ?? app.status}</dd>
            </div>
            <div>
              <dt>{copy.moderation.contacts}</dt>
              <dd>
                {app.phone || "—"}
                <br />
                {app.email || "—"}
              </dd>
            </div>
            {description && (
              <div>
                <dt>{copy.moderation.description}</dt>
                <dd>{description}</dd>
              </div>
            )}
            {app.cuisine?.length > 0 && (
              <div>
                <dt>{copy.moderation.cuisine}</dt>
                <dd>{app.cuisine.join(", ")}</dd>
              </div>
            )}
            {app.hours_text && (
              <div>
                <dt>{copy.moderation.hours}</dt>
                <dd>{app.hours_text}</dd>
              </div>
            )}
            {app.average_check > 0 && (
              <div>
                <dt>{copy.moderation.averageCheck}</dt>
                <dd>{formatMoney(app.average_check, intl)}</dd>
              </div>
            )}
            <div>
              <dt>{copy.moderation.rules}</dt>
              <dd>
                {[
                  app.booking_interval_min
                    ? copy.moderation.bookingInterval.replace("{n}", String(app.booking_interval_min))
                    : null,
                  app.visit_duration_min
                    ? copy.moderation.visitDuration.replace("{n}", String(app.visit_duration_min))
                    : null,
                  app.hold_minutes
                    ? copy.moderation.holdMinutes.replace("{n}", String(app.hold_minutes))
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ") || "—"}
              </dd>
            </div>
          </dl>
          <div>
            <h4>{copy.moderation.photos}</h4>
            {photos.length === 0 ? (
              <p className="ad-muted">{copy.moderation.noPhotos}</p>
            ) : (
              <div className="ad-photos ad-photos--lg">
                {photos.map((url, index) => (
                  <button key={url} type="button" className="ad-photo-btn" onClick={() => onLightbox(index)}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- venue photos from storage */}
                    <img src={mediaUrl(url)} alt="" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </ModalBody>
    </ModalShell>
  );
}

export const APP_FILTER_QUEUE: AppFilter = "queue";
