"use client";

import { useId, useMemo, useState } from "react";
import { useLocale } from "@/components/locale-provider";
import { Button, buttonClassName } from "@/components/ui/button";
import { DayPicker } from "@/components/ui/day-picker";
import { ModalBody, ModalFooter, ModalHeader, ModalShell } from "@/components/ui/modal-shell";
import { ScrollerFade } from "@/components/ui/scroller-fade";
import { useToast } from "@/components/ui/toast-provider";
import { ApiError, pickLocale, updateReservation, type Venue } from "@/lib/api";
import { fill, getAccountCopy, plural } from "@/lib/account-copy";
import { bookingEnd, tableNumbers, type GuestReservation } from "@/lib/account-bookings";
import {
  BOOKING_DAYS_AHEAD,
  DEFAULT_BOOKING_DURATION_MIN,
  DEFAULT_OPENING_HOURS,
  addLocalDays,
  buildBookingSlots,
  startOfLocalDay,
} from "@/lib/booking-slots";
import { venueHoursOn } from "@/lib/venue-hours";
import { googleCalendarUrl, mapsRouteUrl, shareText, type BookingShareInput } from "@/lib/booking-share";
import { CalendarIcon, MapPinIcon } from "@/components/account/account-icons";

/** Longest booking note (as in the booking form). */
const NOTE_MAX = 300;
const GUESTS_MAX = 20;

export function bookingCode(id: string): string {
  return id.replace(/[^a-z0-9]/gi, "").slice(-6).toUpperCase();
}

export function TicketDialog({
  res,
  venue,
  venueName,
  onClose,
}: {
  res: GuestReservation | null;
  venue?: Venue;
  venueName: string;
  onClose: () => void;
}) {
  const { locale, t } = useLocale();
  const copy = getAccountCopy(locale);
  const toast = useToast();
  const titleId = useId();
  if (!res) return <ModalShell open={false} onClose={onClose}>{null}</ModalShell>;

  const start = new Date(res.reserved_for);
  const end = bookingEnd(res);
  const clock = (d: Date) => d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  const tables = tableNumbers(res);
  const shareInput: BookingShareInput = {
    reservationId: res.id,
    venueName,
    address: pickLocale(venue?.address, locale) || undefined,
    lat: venue?.lat,
    lng: venue?.lng,
    start,
    durationMin: res.duration_min || DEFAULT_BOOKING_DURATION_MIN,
    tables,
    guests: res.guests,
    notes: res.notes || undefined,
    url: typeof window === "undefined" ? undefined : `${window.location.origin}/venues/${res.venue_id}`,
    tableLabel: t(tables.length > 1 ? "res.ticket_tables" : "res.ticket_table").toLowerCase(),
    guestsLabel: t("res.guests"),
  };

  async function share() {
    const text = shareText(
      shareInput,
      { table: t("res.ticket_table"), guests: t("res.guests") },
      (d) => `${d.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" })}, ${clock(d)}–${clock(end)}`,
    );
    try {
      if (navigator.share) {
        await navigator.share({ title: venueName, text });
        return;
      }
      await navigator.clipboard.writeText(text);
      toast.show({ message: copy.copied, tone: "success", duration: 2500 });
    } catch {
      /* the guest closed the share sheet */
    }
  }

  return (
    <ModalShell open onClose={onClose} size="sm" labelledBy={titleId} className="acc-ticket-dialog">
      <ModalHeader title={venueName} titleId={titleId} kicker={copy.ticketKicker} subtitle={copy.ticketLead} onClose={onClose} />
      <ModalBody>
        <div className="acc-ticket">
          <div className="acc-ticket-code">
            <span>{copy.ticketCode}</span>
            <strong>{bookingCode(res.id)}</strong>
          </div>
          <dl className="acc-ticket-grid">
            <div>
              <dt>{copy.ticketDate}</dt>
              <dd>{start.toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "long" })}</dd>
            </div>
            <div>
              <dt>{copy.ticketTime}</dt>
              <dd>
                {clock(start)}–{clock(end)}
              </dd>
            </div>
            <div>
              <dt>{copy.ticketTable}</dt>
              <dd>{tables.length ? tables.join(", ") : "—"}</dd>
            </div>
            <div>
              <dt>{copy.ticketGuests}</dt>
              <dd>{res.guests}</dd>
            </div>
          </dl>
          {res.notes ? (
            <p className="acc-note">
              {copy.comment}: {res.notes}
            </p>
          ) : null}
        </div>
      </ModalBody>
      <ModalFooter className="acc-ticket-foot">
        <a href={googleCalendarUrl(shareInput)} target="_blank" rel="noreferrer" className={buttonClassName({ variant: "secondary", size: "md" })}>
          <CalendarIcon />
          <span>{copy.addToCalendar}</span>
        </a>
        <a href={mapsRouteUrl(shareInput)} target="_blank" rel="noreferrer" className={buttonClassName({ variant: "secondary", size: "md" })}>
          <MapPinIcon />
          <span>{copy.route}</span>
        </a>
        <Button variant="primary" size="md" onClick={() => void share()}>
          {copy.share}
        </Button>
      </ModalFooter>
    </ModalShell>
  );
}

function minutesOf(d: Date) {
  return d.getHours() * 60 + d.getMinutes();
}

export function EditBookingDialog({
  res,
  venue,
  venueName,
  onClose,
  onSaved,
}: {
  res: GuestReservation | null;
  venue?: Venue;
  venueName: string;
  onClose: () => void;
  onSaved: (updated: GuestReservation) => void;
}) {
  if (!res) return null;
  return <EditBookingForm key={res.id} res={res} venue={venue} venueName={venueName} onClose={onClose} onSaved={onSaved} />;
}

function EditBookingForm({
  res,
  venue,
  venueName,
  onClose,
  onSaved,
}: {
  res: GuestReservation;
  venue?: Venue;
  venueName: string;
  onClose: () => void;
  onSaved: (updated: GuestReservation) => void;
}) {
  const { locale } = useLocale();
  const copy = getAccountCopy(locale);
  const toast = useToast();
  const titleId = useId();
  const original = useMemo(() => new Date(res.reserved_for), [res.reserved_for]);
  const [day, setDay] = useState<Date>(() => startOfLocalDay(original));
  const [minute, setMinute] = useState<number | null>(() => minutesOf(original));
  const [guests, setGuests] = useState(res.guests || 2);
  const [notes, setNotes] = useState(res.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now] = useState(() => new Date());

  const today = startOfLocalDay(now);
  const lastDay = addLocalDays(today, BOOKING_DAYS_AHEAD - 1);
  const maxDay = original.getTime() > lastDay.getTime() ? startOfLocalDay(original) : lastDay;
  const hoursOn = (d: Date) => (venue ? venueHoursOn(venue, d) : DEFAULT_OPENING_HOURS);
  const hours = hoursOn(day);
  const slots = useMemo(() => {
    if (!hours) return [];
    const list = buildBookingSlots({ day, now, hours, durationMin: res.duration_min || DEFAULT_BOOKING_DURATION_MIN })
      .filter((s) => s.available)
      .map((s) => minutesOf(s.start));
    // The booked time stays pickable even if it is off the grid.
    if (startOfLocalDay(original).getTime() === day.getTime() && !list.includes(minutesOf(original))) {
      list.push(minutesOf(original));
      list.sort((a, b) => a - b);
    }
    return list;
  }, [day, hours, now, original, res.duration_min]);

  // A day without the picked time drops the pick; the guest chooses again.
  const picked = minute !== null && slots.includes(minute) ? minute : null;

  const label = (min: number) =>
    new Date(2000, 0, 1, Math.floor(min / 60), min % 60).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });

  async function save() {
    if (picked === null) return;
    const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(picked / 60), picked % 60);
    const trimmed = notes.trim();
    const changed = at.getTime() !== original.getTime() || guests !== res.guests || trimmed !== (res.notes ?? "").trim();
    if (!changed) {
      toast.show({ message: copy.editNoChanges });
      onClose();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const updated = await updateReservation(res.id, {
        guests,
        reserved_for: at.toISOString(),
        notes: trimmed,
      });
      onSaved({ ...res, ...updated });
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "";
      setError(
        code === "table_not_free"
          ? copy.errTableNotFree
          : code === "not_enough_seats"
            ? copy.errNotEnoughSeats
            : code === "party_too_large"
              ? copy.errPartyTooLarge
              : code === "party_too_small"
                ? copy.errPartyTooSmall
                : code === "invalid_time" || code === "invalid_duration"
                  ? copy.errInvalidTime
                  : code === "invalid_status"
                    ? copy.errInvalidStatus
                    : copy.errGeneric,
      );
    } finally {
      setBusy(false);
    }
  }

  const tables = tableNumbers(res);
  const subtitle = tables.length
    ? `${venueName} · ${fill(tables.length > 1 ? copy.tables : copy.table, { n: tables.join(", ") })}`
    : venueName;

  return (
    <ModalShell open onClose={busy ? () => {} : onClose} size="md" labelledBy={titleId} closeOnBackdrop={false} className="acc-edit-dialog">
      <ModalHeader title={copy.editTitle} titleId={titleId} subtitle={subtitle} onClose={busy ? undefined : onClose} />
      <ModalBody>
        <div className="acc-edit">
          <DayPicker
            label={copy.editDay}
            min={today}
            max={maxDay}
            value={day}
            onChange={setDay}
            isClosed={(d) => hoursOn(d) === null}
            weeksPerPage={1}
          />

          <div className="acc-edit-block">
            <span className="booking-field-label">{copy.editTime}</span>
            {slots.length === 0 ? (
              <p className="acc-hint">{copy.editNoTimes}</p>
            ) : (
              <ScrollerFade trackClassName="acc-time-chips" ariaLabel={copy.editTime} activeKey={picked}>
                {slots.map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`chip${picked === m ? " is-active" : ""}`}
                    aria-pressed={picked === m}
                    onClick={() => setMinute(m)}
                  >
                    {label(m)}
                  </button>
                ))}
              </ScrollerFade>
            )}
          </div>

          <div className="acc-edit-block">
            <span className="booking-field-label" id={`${titleId}-guests`}>
              {copy.editGuests}
            </span>
            <div className="acc-stepper" role="group" aria-labelledby={`${titleId}-guests`}>
              <button
                type="button"
                className="btn btn--secondary btn--sm btn--icon"
                aria-label={copy.fewer}
                disabled={guests <= 1}
                onClick={() => setGuests((g) => Math.max(1, g - 1))}
              >
                −
              </button>
              <output aria-live="polite">{plural(locale, guests, copy.guests)}</output>
              <button
                type="button"
                className="btn btn--secondary btn--sm btn--icon"
                aria-label={copy.more}
                disabled={guests >= GUESTS_MAX}
                onClick={() => setGuests((g) => Math.min(GUESTS_MAX, g + 1))}
              >
                +
              </button>
            </div>
          </div>

          <div className="field acc-edit-block">
            <label htmlFor={`${titleId}-notes`}>{copy.editComment}</label>
            <textarea
              id={`${titleId}-notes`}
              rows={2}
              maxLength={NOTE_MAX}
              placeholder={copy.editCommentPlaceholder}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
            <span className="acc-counter">
              {notes.length}/{NOTE_MAX}
            </span>
          </div>

          <p className="acc-hint">{copy.editTableHint}</p>
          {error ? (
            <p className="acc-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" size="md" disabled={busy} onClick={onClose}>
          {copy.cancelAction}
        </Button>
        <Button variant="primary" size="md" loading={busy} disabled={picked === null} onClick={() => void save()}>
          {copy.editSave}
        </Button>
      </ModalFooter>
    </ModalShell>
  );
}
