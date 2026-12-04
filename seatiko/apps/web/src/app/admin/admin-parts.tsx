"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ModalBody, ModalFooter, ModalHeader, ModalShell } from "@/components/ui/modal-shell";
import {
  DAY_MS,
  formatMoney,
  requestAgeMs,
  slaLevel,
  type AppFilter,
} from "@/lib/admin-console";
import {
  addMonths,
  dayCellState,
  dayKey,
  monthStart,
  monthWeeks,
  parseDayKey,
  startOfDay,
  weekdayHeads,
} from "@/lib/date-picker";
import { googleMapCoordinates } from "@/lib/google-map";
import {
  formatTime,
  mediaUrl,
  pickLocale,
  type AdminOrderDetail,
  type AdminPersonCard,
  type VenueApplication,
} from "@/lib/api";
import { getSiteCopy } from "@/lib/site-copy";
import { StatusBadge } from "@/components/status-badge";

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

export function cuisineNames(
  codes: string[] | undefined,
  labels: Record<string, string>,
): string {
  if (!codes?.length) return "";
  return codes.map((code) => labels[code] ?? code).join(", ");
}

/** Compact custom day field (SelectMenu-style trigger + calendar popover). */
export function AdminDateMenu({
  label,
  value,
  onChange,
  locale,
  placeholder,
  clearLabel,
  min,
  max,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  locale: Locale;
  placeholder: string;
  clearLabel: string;
  min?: Date;
  max?: Date;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number } | null>(null);
  const selected = value ? parseDayKey(value) : null;
  const today = useMemo(() => startOfDay(new Date()), []);
  const rangeMin = min ?? new Date(today.getFullYear() - 2, 0, 1);
  const rangeMax = max ?? today;
  const [anchor, setAnchor] = useState<Date>(() => selected ?? today);
  const month = useMemo(() => monthStart(anchor), [anchor]);
  const weeks = useMemo(() => monthWeeks(month), [month]);
  const heads = useMemo(() => weekdayHeads(locale), [locale]);
  const monthTitle = useMemo(() => {
    const raw = month.toLocaleDateString(locale, { month: "long", year: "numeric" });
    return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : raw;
  }, [month, locale]);
  const prevMonth = addMonths(month, -1);
  const nextMonth = addMonths(month, 1);
  const canPrev =
    new Date(prevMonth.getFullYear(), prevMonth.getMonth() + 1, 0).getTime() >= startOfDay(rangeMin).getTime();
  const canNext = startOfDay(nextMonth).getTime() <= startOfDay(rangeMax).getTime();
  const display = selected
    ? selected.toLocaleDateString(locale, { day: "2-digit", month: "2-digit", year: "numeric" })
    : placeholder;

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const place = () => {
      const rect = triggerRef.current!.getBoundingClientRect();
      const width = Math.min(Math.max(320, rect.width), window.innerWidth - 24);
      const left = Math.min(Math.max(12, rect.left), window.innerWidth - width - 12);
      const popH = popoverRef.current?.offsetHeight ?? 340;
      const below = rect.bottom + 6;
      const top =
        below + popH > window.innerHeight - 12 && rect.top - 6 - popH > 12
          ? rect.top - 6 - popH
          : Math.min(below, window.innerHeight - popH - 12);
      setCoords({ top, left, width });
    };
    place();
    const frame = requestAnimationFrame(place);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, monthTitle, value]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const popover =
    open && coords && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={popoverRef}
            className="ad-date-popover"
            role="dialog"
            aria-label={label}
            style={{ top: coords.top, left: coords.left, width: coords.width }}
          >
            <div className="day-picker-cal ad-date-cal">
              <div className="day-picker-cal-head">
                <button
                  type="button"
                  className="btn btn--secondary btn--sm btn--icon"
                  disabled={!canPrev}
                  aria-label="‹"
                  onClick={() => setAnchor(prevMonth)}
                >
                  ‹
                </button>
                <strong aria-live="polite">{monthTitle}</strong>
                <button
                  type="button"
                  className="btn btn--secondary btn--sm btn--icon"
                  disabled={!canNext}
                  aria-label="›"
                  onClick={() => setAnchor(nextMonth)}
                >
                  ›
                </button>
              </div>
              <div className="day-picker-grid" role="grid">
                <div className="day-picker-row is-heads" role="row">
                  {heads.map((head) => (
                    <span key={head} role="columnheader" className="day-picker-wd">
                      {head}
                    </span>
                  ))}
                </div>
                {weeks.map((week) => (
                  <div key={dayKey(week[0])} className="day-picker-row" role="row">
                    {week.map((day) => {
                      const cell = dayCellState({
                        date: day,
                        min: rangeMin,
                        max: rangeMax,
                        today,
                        selected,
                        isClosed: () => false,
                        month,
                      });
                      return (
                        <span key={cell.key} role="gridcell" className="day-picker-cell-wrap">
                          <button
                            type="button"
                            className={[
                              "day-picker-cell",
                              cell.outside ? "is-outside" : "",
                              cell.today ? "is-today" : "",
                              cell.selected ? "is-active" : "",
                            ]
                              .filter(Boolean)
                              .join(" ")}
                            disabled={!cell.enabled}
                            onClick={() => {
                              onChange(dayKey(day));
                              setOpen(false);
                            }}
                          >
                            {day.getDate()}
                          </button>
                        </span>
                      );
                    })}
                  </div>
                ))}
              </div>
              {value ? (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm ad-date-clear"
                  onClick={() => {
                    onChange("");
                    setOpen(false);
                  }}
                >
                  {clearLabel}
                </button>
              ) : null}
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <div className="ad-filter-field" ref={rootRef}>
      <span className="ad-filter-label">{label}</span>
      <button
        ref={triggerRef}
        type="button"
        className={`ad-date-trigger${open ? " is-open" : ""}${value ? "" : " is-empty"}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (!open) setAnchor(monthStart(selected ?? today));
          setOpen(!open);
        }}
      >
        <span>{display}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {popover}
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
  cuisineLabels,
  ownerName,
  busy,
  onClose,
  onLightbox,
  onTake,
  onApprove,
  onReject,
  onPublish,
}: {
  app: VenueApplication | null;
  locale: Locale;
  intl: string;
  copy: AdminCopy;
  cuisineLabels: Record<string, string>;
  ownerName: string;
  busy: boolean;
  onClose: () => void;
  onLightbox: (index: number) => void;
  onTake: (id: string) => void;
  onApprove: (id: string) => void;
  onReject: (id: string, reason: string) => void;
  onPublish: (id: string) => void;
}) {
  const titleId = useId();
  const open = Boolean(app);

  if (!app) return null;

  return (
    <ModalShell open={open} onClose={busy ? () => {} : onClose} size="lg" labelledBy={titleId} className="ad-app-detail">
      <ModalHeader title={copy.moderation.detailTitle} titleId={titleId} onClose={busy ? undefined : onClose} />
      <ApplicationDetailBody
        key={app.id}
        app={app}
        locale={locale}
        intl={intl}
        copy={copy}
        cuisineLabels={cuisineLabels}
        ownerName={ownerName}
        busy={busy}
        onLightbox={onLightbox}
        onTake={onTake}
        onApprove={onApprove}
        onReject={onReject}
        onPublish={onPublish}
      />
    </ModalShell>
  );
}

function ApplicationDetailBody({
  app,
  locale,
  intl,
  copy,
  cuisineLabels,
  ownerName,
  busy,
  onLightbox,
  onTake,
  onApprove,
  onReject,
  onPublish,
}: {
  app: VenueApplication;
  locale: Locale;
  intl: string;
  copy: AdminCopy;
  cuisineLabels: Record<string, string>;
  ownerName: string;
  busy: boolean;
  onLightbox: (index: number) => void;
  onTake: (id: string) => void;
  onApprove: (id: string) => void;
  onReject: (id: string, reason: string) => void;
  onPublish: (id: string) => void;
}) {
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const description = pickLocale(app.description, locale) || pickLocale(app.description, "ru");
  const address = pickLocale(app.address, locale) || pickLocale(app.address, "ru");
  const name = pickLocale(app.name, locale) || pickLocale(app.name, "ru");
  const photos = app.photo_urls ?? [];
  const cuisine = cuisineNames(app.cuisine, cuisineLabels);
  const canReview = app.status === "SUBMITTED" || app.status === "UNDER_REVIEW";

  return (
    <>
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
            {cuisine && (
              <div>
                <dt>{copy.moderation.cuisine}</dt>
                <dd>{cuisine}</dd>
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
          {rejectOpen && (
            <div className="ad-reject">
              <RejectPresets
                presets={copy.moderation.rejectPresets}
                onPick={(value) => setRejectReason(value)}
              />
              <textarea
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder={copy.moderation.rejectReason}
              />
            </div>
          )}
        </div>
      </ModalBody>
      {(canReview || app.status === "APPROVED" || rejectOpen) && (
        <ModalFooter>
          {app.status === "SUBMITTED" && (
            <button
              type="button"
              className="btn btn--secondary btn--md"
              disabled={busy}
              onClick={() => onTake(app.id)}
            >
              {copy.moderation.take}
            </button>
          )}
          {canReview && !rejectOpen && (
            <>
              <button
                type="button"
                className="btn btn--primary btn--md"
                disabled={busy}
                onClick={() => onApprove(app.id)}
              >
                {copy.moderation.approve}
              </button>
              <button
                type="button"
                className="btn btn--danger-outline btn--md"
                disabled={busy}
                onClick={() => setRejectOpen(true)}
              >
                {copy.moderation.reject}
              </button>
            </>
          )}
          {rejectOpen && (
            <>
              <button
                type="button"
                className="btn btn--secondary btn--md"
                disabled={busy}
                onClick={() => {
                  setRejectOpen(false);
                  setRejectReason("");
                }}
              >
                {copy.close}
              </button>
              <button
                type="button"
                className="btn btn--danger btn--md"
                disabled={busy || rejectReason.trim().length < 3}
                onClick={() => onReject(app.id, rejectReason.trim())}
              >
                {copy.moderation.confirmReject}
              </button>
            </>
          )}
          {app.status === "APPROVED" && !rejectOpen && (
            <button
              type="button"
              className="btn btn--primary btn--md"
              disabled={busy}
              onClick={() => onPublish(app.id)}
            >
              {copy.moderation.publish}
            </button>
          )}
        </ModalFooter>
      )}
    </>
  );
}

export const APP_FILTER_QUEUE: AppFilter = "queue";

const fillTpl = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));

/** Person card drawer: venues as owner/staff and recent bookings/orders (BACKEND_TASKS №80). */
export function PersonCardModal({
  card,
  locale,
  intl,
  copy,
  roleLabel,
  formatWhen,
  busy,
  onClose,
}: {
  card: AdminPersonCard | null;
  locale: Locale;
  intl: string;
  copy: AdminCopy;
  roleLabel: (role: string) => string;
  formatWhen: (iso: string) => string;
  busy: boolean;
  onClose: () => void;
}) {
  const titleId = useId();
  if (!card) return null;
  const p = card.person;
  const name = p.display_name?.trim() || `${p.first_name} ${p.last_name}`.trim() || p.email;
  const people = copy.people;

  return (
    <ModalShell open onClose={busy ? () => {} : onClose} size="lg" labelledBy={titleId} className="ad-person-card">
      <ModalHeader title={people.cardTitle} titleId={titleId} onClose={busy ? undefined : onClose} />
      <ModalBody>
        <div className="ad-detail-grid">
          <div>
            <h3>{name}</h3>
            <p className="ad-muted">{p.email}</p>
            {p.phone ? <p className="ad-muted">{p.phone}</p> : null}
          </div>
          <dl className="ad-history-kv">
            <div>
              <dt>{people.role}</dt>
              <dd>
                <span className={`ad-pill${p.role === "admin" ? " is-role-admin" : ""}`}>{roleLabel(p.role)}</span>
              </dd>
            </div>
            <div>
              <dt>{people.access}</dt>
              <dd>
                {p.blocked ? <span className="ad-pill is-blocked">{people.blocked}</span> : <span className="ad-muted">{people.active}</span>}
              </dd>
            </div>
            <div>
              <dt>Email</dt>
              <dd>{p.email_verified ? people.verified : people.unverified}</dd>
            </div>
            <div>
              <dt>{people.created}</dt>
              <dd>{formatTime(p.created_at)}</dd>
            </div>
          </dl>
        </div>

        <section className="ad-person-section">
          <h4>{people.venues}</h4>
          {card.venues.length === 0 ? (
            <p className="ad-muted">{people.emptyVenues}</p>
          ) : (
            <ul className="ad-person-list">
              {card.venues.map((v) => {
                const venueName = pickLocale(v.name, locale) || pickLocale(v.name, "ru") || "—";
                const key = `${v.relation}-${v.venue_id ?? v.application_id ?? venueName}-${v.role}`;
                return (
                  <li key={key}>
                    <strong>{venueName}</strong>
                    <span className="ad-person-meta">
                      <span className="ad-pill">{v.relation === "owner" ? people.relationOwner : people.relationStaff}</span>
                      <span className="ad-muted">{v.role_title || v.role}</span>
                      <StatusBadge status={v.status} />
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="ad-person-section">
          <h4>{people.bookings}</h4>
          {card.reservations.length === 0 ? (
            <p className="ad-muted">{people.emptyBookings}</p>
          ) : (
            <ul className="ad-person-list">
              {card.reservations.map((r) => (
                <li key={r.id}>
                  <strong>{formatWhen(r.reserved_for)}</strong>
                  <span className="ad-person-meta">
                    <span>{pickLocale(r.venue_name, locale) || pickLocale(r.venue_name, "ru") || "—"}</span>
                    <span className="ad-muted">{fillTpl(people.guests, { n: r.guests })}</span>
                    <StatusBadge status={r.status} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="ad-person-section">
          <h4>{people.orders}</h4>
          {card.orders.length === 0 ? (
            <p className="ad-muted">{people.emptyOrders}</p>
          ) : (
            <ul className="ad-person-list">
              {card.orders.map((o) => (
                <li key={o.id}>
                  <strong>{formatMoney(o.total, intl)}</strong>
                  <span className="ad-person-meta">
                    <span>{pickLocale(o.venue_name, locale) || pickLocale(o.venue_name, "ru") || "—"}</span>
                    <span className="ad-muted">{fillTpl(people.items, { n: o.items_count })}</span>
                    <StatusBadge status={o.status} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </ModalBody>
      <ModalFooter>
        <button type="button" className="btn btn--secondary btn--md" disabled={busy} onClick={onClose}>
          {people.close}
        </button>
      </ModalFooter>
    </ModalShell>
  );
}

/**
 * Order card of the payments tab (BACKEND_TASKS №81): lines, the payment from the payments table and
 * the refund. Payment at the venue cannot be refunded online, so the button stays off with the reason.
 */
export function OrderCardModal({
  order,
  loading,
  failed,
  locale,
  intl,
  copy,
  formatWhen,
  busy,
  onRefund,
  onClose,
}: {
  order: AdminOrderDetail | null;
  loading: boolean;
  failed: boolean;
  locale: Locale;
  intl: string;
  copy: AdminCopy;
  formatWhen: (iso: string) => string;
  busy: boolean;
  onRefund: (input: { amount?: number; reason: string }) => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const o = copy.orders;
  const [refundOpen, setRefundOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const p = order?.payment;
  const left = p?.refundable_amount ?? 0;
  const parsedAmount = amount ? Number(amount) : left;
  const amountOk = Number.isInteger(parsedAmount) && parsedAmount >= 1 && parsedAmount <= left && (p?.partial_refunds || parsedAmount === left);
  const refundNote = p && !p.refundable ? (p.refund_unavailable_reason === "provider_unavailable" ? o.refundVenue : o.refundNothing) : null;

  return (
    <ModalShell open onClose={busy ? () => {} : onClose} size="lg" labelledBy={titleId} className="ad-order-card">
      <ModalHeader title={order ? `${o.cardTitle} ${order.check_number || order.id.slice(0, 8)}` : o.cardTitle} titleId={titleId} onClose={busy ? undefined : onClose} />
      <ModalBody>
        {loading ? (
          <p className="ad-muted" role="status">
            {o.cardLoading}
          </p>
        ) : failed || !order || !p ? (
          <p className="ad-bad" role="alert">
            {o.cardError}
          </p>
        ) : (
          <>
            <div className="ad-detail-grid">
              <div>
                <h3>{pickLocale(order.venue_name ?? { ru: "", en: "", ro: "" }, locale) || "—"}</h3>
                <p className="ad-muted">{formatWhen(order.created_at)}</p>
                {order.guest ? (
                  <p className="ad-muted">
                    {o.guestLabel}: {order.guest.name || order.guest.email}
                  </p>
                ) : null}
                {order.reservation ? (
                  <p className="ad-muted">
                    {o.booking}: {formatWhen(order.reservation.reserved_for)}
                  </p>
                ) : null}
                {order.session?.table_number ? <p className="ad-muted">{o.table.replace("{n}", String(order.session.table_number))}</p> : null}
              </div>
              <dl className="ad-history-kv">
                <div>
                  <dt>{o.status}</dt>
                  <dd>
                    <StatusBadge status={order.status} />
                  </dd>
                </div>
                <div>
                  <dt>{o.paymentStatus}</dt>
                  <dd>{o.paymentStatuses[p.status] ?? p.status}</dd>
                </div>
                <div>
                  <dt>{o.paymentMethod}</dt>
                  <dd>{p.method ? (o.methods[p.method] ?? p.method) : "—"}</dd>
                </div>
                {p.provider ? (
                  <div>
                    <dt>{o.paymentProvider}</dt>
                    <dd>{o.providers[p.provider] ?? p.provider}</dd>
                  </div>
                ) : null}
                {p.paid_at ? (
                  <div>
                    <dt>{o.paidAt}</dt>
                    <dd>{formatWhen(p.paid_at)}</dd>
                  </div>
                ) : null}
                {p.check_number ? (
                  <div>
                    <dt>{o.checkNumber}</dt>
                    <dd>{p.check_number}</dd>
                  </div>
                ) : null}
                <div>
                  <dt>{o.amount}</dt>
                  <dd>{formatMoney(p.amount, intl)}</dd>
                </div>
                {p.refunded_amount > 0 ? (
                  <div>
                    <dt>{o.refunded}</dt>
                    <dd>{formatMoney(p.refunded_amount, intl)}</dd>
                  </div>
                ) : null}
              </dl>
            </div>

            <section className="ad-person-section">
              <h4>{o.items}</h4>
              <ul className="ad-person-list">
                {order.items.map((it, i) => (
                  <li key={`${it.menu_item_id}-${i}`}>
                    <strong>{pickLocale(it.name, locale) || pickLocale(it.name, "ru") || "—"}</strong>
                    <span className="ad-person-meta">
                      <span className="ad-muted">
                        {it.qty} × {formatMoney(it.price, intl)}
                      </span>
                      <span>{formatMoney(it.line_total, intl)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            {p.refunds.length ? (
              <section className="ad-person-section">
                <h4>{o.refunds}</h4>
                <ul className="ad-person-list">
                  {p.refunds.map((r) => (
                    <li key={r.id}>
                      <strong>{formatMoney(r.amount, intl)}</strong>
                      <span className="ad-person-meta">
                        <span className="ad-muted">{formatWhen(r.created_at)}</span>
                        <span className="ad-pill">{r.status}</span>
                        {r.reason ? <span className="ad-muted">{r.reason}</span> : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            <section className="ad-person-section ad-refund">
              {refundNote ? (
                <p className="ad-refund-note" role="note">
                  {refundNote}
                </p>
              ) : null}
              {refundOpen && p.refundable ? (
                <div className="ad-reject ad-refund-form">
                  <label className="ad-filter-field">
                    <span className="ad-filter-label">{o.refundAmount}</span>
                    <input
                      className="ad-search"
                      inputMode="numeric"
                      value={amount}
                      placeholder={String(left)}
                      disabled={busy || !p.partial_refunds}
                      onChange={(e) => setAmount(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    />
                  </label>
                  <textarea value={reason} maxLength={500} placeholder={o.refundReason} disabled={busy} onChange={(e) => setReason(e.target.value)} />
                </div>
              ) : null}
            </section>
          </>
        )}
      </ModalBody>
      <ModalFooter>
        <button type="button" className="btn btn--secondary btn--md" disabled={busy} onClick={onClose}>
          {o.close}
        </button>
        {p ? (
          refundOpen && p.refundable ? (
            <button
              type="button"
              className="btn btn--danger btn--md"
              disabled={busy || !amountOk || reason.trim().length < 1}
              onClick={() => onRefund({ amount: amount ? parsedAmount : undefined, reason: reason.trim() })}
            >
              {o.refundConfirm}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn--danger-outline btn--md"
              disabled={!p.refundable || busy}
              title={refundNote ?? undefined}
              onClick={() => setRefundOpen(true)}
            >
              {o.refund}
            </button>
          )
        ) : null}
      </ModalFooter>
    </ModalShell>
  );
}
