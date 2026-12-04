"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useLocale } from "@/components/locale-provider";
import { Button, ButtonLink } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useToast } from "@/components/ui/toast-provider";
import { CANCEL_UNDO_MS } from "@/components/booking-confirmation";
import {
  cancelReservation,
  clearHistoryReservations,
  confirmArrival,
  deleteReservation,
  fetchReservations,
  pickLocale,
  type EventInquiry,
  type Venue,
} from "@/lib/api";
import { fill, getAccountCopy, plural } from "@/lib/account-copy";
import {
  bookingTone,
  canCancel,
  canConfirmArrival,
  canEdit,
  canLeaveReview,
  splitBookings,
  tableNumbers,
  type BookingTone,
  type GuestReservation,
} from "@/lib/account-bookings";
import { venueBookingHref } from "@/lib/booking-link";
import { EditBookingDialog, TicketDialog } from "@/components/account/account-booking-dialogs";
import { BookingReviewCard, ReviewDialog } from "@/components/account/account-review-dialog";
import {
  CalendarIcon,
  CheckIcon,
  ClockIcon,
  MapPinIcon,
  MessageIcon,
  PencilIcon,
  PhoneIcon,
  StarIcon,
  TicketIcon,
  TrashIcon,
  UserIcon,
  XCircleIcon,
} from "@/components/account/account-icons";

type Props = {
  reservations: GuestReservation[];
  setReservations: (update: (prev: GuestReservation[]) => GuestReservation[]) => void;
  inquiries: EventInquiry[];
  venues: Map<string, Venue>;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  focusId: string | null;
};

export function AccountBookings({ reservations, setReservations, inquiries, venues, loading, failed, onRetry, focusId }: Props) {
  const { locale, t } = useLocale();
  const copy = getAccountCopy(locale);
  const toast = useToast();
  const { upcoming, history } = useMemo(() => splitBookings(reservations), [reservations]);
  const [sub, setSub] = useState<"active" | "history">(() =>
    focusId && history.some((r) => r.id === focusId) && !upcoming.some((r) => r.id === focusId) ? "history" : "active",
  );
  const [ticket, setTicket] = useState<GuestReservation | null>(null);
  const [editing, setEditing] = useState<GuestReservation | null>(null);
  const [reviewing, setReviewing] = useState<GuestReservation | null>(null);
  const [cancelling, setCancelling] = useState<GuestReservation | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  /** Bookings hidden while "Cancelled · Undo" is on screen. */
  const [pendingCancel, setPendingCancel] = useState<string[]>([]);

  const now = new Date();
  const upcomingInquiries = inquiries.filter((q) => new Date(q.preferred_date).getTime() > now.getTime() - 86_400_000);
  const venueName = (res: { venue_id: string; venue_name?: GuestReservation["venue_name"] }) =>
    pickLocale(res.venue_name, locale) || pickLocale(venues.get(res.venue_id)?.name, locale) || copy.venueFallback;
  const when = (iso: string) =>
    new Date(iso).toLocaleString(locale, { weekday: "short", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  const tablesLabel = (res: GuestReservation) => {
    const nums = tableNumbers(res);
    if (!nums.length) return null;
    return fill(nums.length > 1 ? copy.tables : copy.table, { n: nums.join(", ") });
  };

  const statusText: Record<BookingTone, string> = {
    confirmed: copy.statusConfirmed,
    pending: copy.statusPending,
    "checked-in": copy.statusCheckedIn,
    cancelled: copy.statusCancelled,
    "no-show": copy.statusNoShow,
    done: copy.statusDone,
  };
  const statusOf = (res: GuestReservation) => {
    const tone = bookingTone(res);
    if (tone === "cancelled" && res.cancelled_by === "venue") return copy.statusCancelledByVenue;
    return statusText[tone];
  };

  async function arrive(res: GuestReservation) {
    setBusyId(res.id);
    try {
      const updated = await confirmArrival(res.id);
      setReservations((prev) => prev.map((r) => (r.id === res.id ? { ...r, ...updated } : r)));
      toast.show({ message: copy.arrivedDone, tone: "success" });
    } catch {
      toast.show({ message: copy.arrivedFailed, tone: "error" });
    } finally {
      setBusyId(null);
    }
  }

  /** Same as the venue page: the booking hides at once and the request goes out when "Undo" runs out. */
  function cancel(res: GuestReservation) {
    setCancelling(null);
    setPendingCancel((ids) => [...ids, res.id]);
    const unhide = () => setPendingCancel((ids) => ids.filter((id) => id !== res.id));
    toast.show({
      message: `${t("booking.cancelled_toast")} · ${venueName(res)}`,
      actionLabel: t("booking.undo"),
      duration: CANCEL_UNDO_MS,
      onAction: unhide,
      onExpire: () => {
        cancelReservation(res.id)
          .then((updated) => {
            setReservations((prev) => prev.map((r) => (r.id === res.id ? { ...r, ...updated, status: "CANCELLED" } : r)));
          })
          .catch(() => toast.show({ message: copy.errGeneric, tone: "error" }))
          .finally(unhide);
      },
    });
  }

  async function remove(res: GuestReservation) {
    setBusyId(res.id);
    try {
      await deleteReservation(res.id);
      setReservations((prev) => prev.filter((r) => r.id !== res.id));
      toast.show({ message: copy.removedFromHistory });
    } catch {
      toast.show({ message: copy.removeFailed, tone: "error" });
    } finally {
      setBusyId(null);
    }
  }

  async function clearHistory() {
    setClearing(true);
    try {
      await clearHistoryReservations();
      // The server decides what counts as history; read the list back instead of guessing.
      const fresh = await fetchReservations().catch(() => null);
      setReservations((prev) => fresh ?? prev.filter((r) => !history.some((h) => h.id === r.id)));
      toast.show({ message: copy.clearHistoryDone, tone: "success" });
    } catch {
      toast.show({ message: copy.clearHistoryFailed, tone: "error" });
    } finally {
      setClearing(false);
      setConfirmClear(false);
    }
  }

  const visibleUpcoming = upcoming.filter((r) => !pendingCancel.includes(r.id));

  return (
    <div className="guest-panel guest-bookings-panel">
      <div className="guest-panel-header">
        <div>
          <h2>{copy.bookingsTitle}</h2>
          <p>{copy.bookingsLead}</p>
        </div>
        <ButtonLink href="/book" variant="primary" size="md" className="guest-new-booking-btn">
          {copy.bookTableCta}
        </ButtonLink>
      </div>

      <div className="acc-subtabs-row">
        <div className="seg guest-booking-subtabs" role="group" aria-label={copy.subtabsLabel}>
          <button
            type="button"
            aria-pressed={sub === "active"}
            className={`seg-item guest-booking-subtab${sub === "active" ? " is-active" : ""}`}
            onClick={() => setSub("active")}
          >
            <span>{copy.subtabActive}</span>
            <span className="guest-subtab-badge">{visibleUpcoming.length + upcomingInquiries.length}</span>
          </button>
          <button
            type="button"
            aria-pressed={sub === "history"}
            className={`seg-item guest-booking-subtab${sub === "history" ? " is-active" : ""}`}
            onClick={() => setSub("history")}
          >
            <span>{copy.subtabHistory}</span>
            <span className="guest-subtab-badge">{history.length}</span>
          </button>
        </div>
        {sub === "history" && history.length > 0 ? (
          <Button variant="danger-outline" size="sm" leftIcon={<TrashIcon />} loading={clearing} onClick={() => setConfirmClear(true)}>
            {copy.clearHistory}
          </Button>
        ) : null}
      </div>

      {loading ? (
        <div className="acc-list" aria-busy="true" aria-label={copy.loadingBookings}>
          {[0, 1].map((i) => (
            <div key={i} className="acc-skeleton" />
          ))}
        </div>
      ) : failed ? (
        <div className="guest-empty-state">
          <h3>{copy.bookingsError}</h3>
          <p>{copy.loadErrorHint}</p>
          <Button variant="secondary" size="md" onClick={onRetry}>
            {copy.retry}
          </Button>
        </div>
      ) : sub === "active" ? (
        <>
          {upcomingInquiries.length > 0 ? (
            <section className="acc-section" aria-labelledby="acc-inquiries-title">
              <h3 id="acc-inquiries-title" className="acc-section-title">
                {copy.inquiriesTitle}
              </h3>
              <div className="acc-list">
                {upcomingInquiries.map((q) => (
                  <InquiryCard key={q.id} inquiry={q} venueName={venueName(q)} when={when(q.preferred_date)} />
                ))}
              </div>
            </section>
          ) : null}

          {visibleUpcoming.length === 0 ? (
            upcomingInquiries.length === 0 ? (
              <div className="guest-empty-state">
                <div className="guest-empty-icon">
                  <CalendarIcon />
                </div>
                <h3>{copy.noActive}</h3>
                <p>{copy.noActiveHint}</p>
                <div className="guest-empty-actions">
                  <ButtonLink href="/book" variant="primary" size="md">
                    {copy.bookTableCta}
                  </ButtonLink>
                  <ButtonLink href="/venues" variant="secondary" size="md">
                    {copy.browseVenues}
                  </ButtonLink>
                </div>
              </div>
            ) : null
          ) : (
            <div className="acc-list">
              {visibleUpcoming.map((res) => {
                const tone = bookingTone(res);
                const tables = tablesLabel(res);
                return (
                  <article
                    key={res.id}
                    id={`reservation-${res.id}`}
                    className={`guest-booking-card acc-booking${res.id === focusId ? " is-focused" : ""}`}
                  >
                    <div className="acc-booking-top">
                      <Link href={`/venues/${res.venue_id}`} className="acc-booking-venue">
                        {venueName(res)}
                      </Link>
                      <span className={`guest-status-pill ${tone}`}>{statusOf(res)}</span>
                    </div>
                    <ul className="acc-meta">
                      <li>
                        <ClockIcon /> {when(res.reserved_for)}
                      </li>
                      <li>
                        <UserIcon size={14} /> {plural(locale, res.guests, copy.guests)}
                      </li>
                      {tables ? (
                        <li>
                          <MapPinIcon /> {tables}
                        </li>
                      ) : null}
                    </ul>
                    {res.notes ? (
                      <p className="acc-note">
                        {copy.comment}: {res.notes}
                      </p>
                    ) : null}
                    {res.preorder ? <PreorderLine res={res} /> : null}
                    <div className="acc-actions">
                      {canConfirmArrival(res) ? (
                        <Button
                          variant="primary"
                          size="md"
                          leftIcon={<CheckIcon />}
                          loading={busyId === res.id}
                          title={copy.arrivedHint}
                          onClick={() => void arrive(res)}
                        >
                          {copy.arrived}
                        </Button>
                      ) : null}
                      <Button variant="secondary" size="md" leftIcon={<TicketIcon />} onClick={() => setTicket(res)}>
                        {copy.ticket}
                      </Button>
                      {canEdit(res) ? (
                        <Button variant="secondary" size="md" leftIcon={<PencilIcon />} onClick={() => setEditing(res)}>
                          {copy.edit}
                        </Button>
                      ) : null}
                      {res.status === "CONFIRMED" ? <PreorderButton res={res} /> : null}
                      {canCancel(res) ? (
                        <Button
                          variant="danger-outline"
                          size="md"
                          leftIcon={<XCircleIcon />}
                          className="acc-cancel"
                          onClick={() => setCancelling(res)}
                        >
                          {copy.cancel}
                        </Button>
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      ) : history.length === 0 ? (
        <div className="guest-empty-state">
          <div className="guest-empty-icon">
            <ClockIcon size={16} />
          </div>
          <h3>{copy.noHistory}</h3>
          <p>{copy.noHistoryHint}</p>
        </div>
      ) : (
        <div className="acc-list">
          {history.map((res) => {
            const tone = bookingTone(res);
            const tables = tablesLabel(res);
            return (
              <article
                key={res.id}
                id={`reservation-${res.id}`}
                className={`guest-booking-card acc-booking is-history${tone === "cancelled" ? " is-cancelled" : ""}${res.id === focusId ? " is-focused" : ""}`}
              >
                <div className="acc-booking-top">
                  <Link href={`/venues/${res.venue_id}`} className="acc-booking-venue">
                    {venueName(res)}
                  </Link>
                  <span className={`guest-status-pill ${tone === "done" ? "completed" : tone === "no-show" ? "cancelled" : tone}`}>
                    {statusOf(res)}
                  </span>
                </div>
                <ul className="acc-meta">
                  <li>
                    <ClockIcon /> {when(res.reserved_for)}
                  </li>
                  <li>
                    <UserIcon size={14} /> {plural(locale, res.guests, copy.guests)}
                  </li>
                  {tables ? (
                    <li>
                      <MapPinIcon /> {tables}
                    </li>
                  ) : null}
                </ul>
                {res.cancel_reason ? <p className="acc-note">{res.cancel_reason}</p> : null}
                {res.review ? <BookingReviewCard review={res.review} /> : null}
                <div className="acc-actions">
                  {canLeaveReview(res) ? (
                    <Button variant="primary" size="md" leftIcon={<StarIcon />} onClick={() => setReviewing(res)}>
                      {copy.leaveReview}
                    </Button>
                  ) : null}
                  <ButtonLink href={venueBookingHref(res.venue_id)} variant={canLeaveReview(res) ? "secondary" : "primary"} size="md">
                    {copy.rebook}
                  </ButtonLink>
                  <Button
                    variant="ghost"
                    size="md"
                    leftIcon={<TrashIcon />}
                    loading={busyId === res.id}
                    className="acc-remove"
                    onClick={() => void remove(res)}
                  >
                    {copy.removeFromHistory}
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <TicketDialog res={ticket} venue={ticket ? venues.get(ticket.venue_id) : undefined} venueName={ticket ? venueName(ticket) : ""} onClose={() => setTicket(null)} />
      <EditBookingDialog
        res={editing}
        venue={editing ? venues.get(editing.venue_id) : undefined}
        venueName={editing ? venueName(editing) : ""}
        onClose={() => setEditing(null)}
        onSaved={(updated) => {
          setReservations((prev) => prev.map((r) => (r.id === updated.id ? { ...r, ...updated } : r)));
          setEditing(null);
          toast.show({ message: copy.editSaved, tone: "success" });
        }}
      />
      <ReviewDialog
        res={reviewing}
        venueName={reviewing ? venueName(reviewing) : ""}
        onClose={() => setReviewing(null)}
        onSaved={(review) => {
          if (!reviewing) return;
          const id = reviewing.id;
          setReservations((prev) => prev.map((r) => (r.id === id ? { ...r, review } : r)));
          setReviewing(null);
          toast.show({ message: copy.reviewSent, tone: "success" });
        }}
      />
      <ConfirmDialog
        open={cancelling !== null}
        title={copy.cancelTitle}
        body={cancelling ? fill(copy.cancelBody, { venue: venueName(cancelling), when: when(cancelling.reserved_for) }) : null}
        confirmLabel={copy.cancelConfirm}
        cancelLabel={copy.keep}
        onConfirm={() => cancelling && cancel(cancelling)}
        onCancel={() => setCancelling(null)}
      />
      <ConfirmDialog
        open={confirmClear}
        title={copy.clearHistoryTitle}
        body={copy.clearHistoryBody}
        confirmLabel={copy.clearHistoryConfirm}
        cancelLabel={copy.keep}
        busy={clearing}
        onConfirm={() => void clearHistory()}
        onCancel={() => setConfirmClear(false)}
      />
    </div>
  );
}

function PreorderLine({ res }: { res: GuestReservation }) {
  const { t } = useLocale();
  if (!res.preorder) return null;
  return (
    <p className="acc-note">
      {t("account.preorder_summary", {
        count: t("account.preorder_items", { count: res.preorder.items.reduce((sum, line) => sum + line.qty, 0) }),
        total: res.preorder.total,
      })}
      {res.preorder.status === "PREPARING" ? ` · ${t("account.preorder_preparing")}` : ""}
    </p>
  );
}

function PreorderButton({ res }: { res: GuestReservation }) {
  const { t } = useLocale();
  return (
    <ButtonLink href={`/venues/${res.venue_id}/menu?preorder=${encodeURIComponent(res.id)}`} variant="secondary" size="md">
      {res.preorder ? t("account.preorder_edit") : t("account.preorder_add")}
    </ButtonLink>
  );
}

function InquiryCard({ inquiry, venueName, when }: { inquiry: EventInquiry; venueName: string; when: string }) {
  const { locale } = useLocale();
  const copy = getAccountCopy(locale);
  const type = copy.inquiryTypes[inquiry.event_type] ?? copy.inquiryTypes.other;
  const status = (inquiry.status || "PENDING").toUpperCase();
  const statusLabel =
    status === "PENDING" ? copy.inquiryPending : ["CONFIRMED", "ACCEPTED", "AGREED"].includes(status) ? copy.inquiryConfirmed : copy.inquiryDeclined;
  const tone = status === "PENDING" ? "pending" : statusLabel === copy.inquiryConfirmed ? "confirmed" : "cancelled";
  const phone = inquiry.admin_phone?.trim();
  const telegram = inquiry.admin_telegram?.trim().replace(/^@/, "");
  return (
    <article className="guest-booking-card acc-booking acc-inquiry">
      <div className="acc-booking-top">
        <div className="acc-inquiry-head">
          <span className="acc-kicker">{type}</span>
          <Link href={`/venues/${inquiry.venue_id}`} className="acc-booking-venue">
            {venueName}
          </Link>
        </div>
        <span className={`guest-status-pill ${tone}`}>{statusLabel}</span>
      </div>
      <ul className="acc-meta">
        <li>
          <ClockIcon /> {when}
        </li>
        <li>
          <UserIcon size={14} /> {plural(locale, inquiry.guest_count, copy.guests)}
        </li>
        <li>
          <MessageIcon size={14} /> {inquiry.contact_method === "chat" ? copy.inquiryContactChat : copy.inquiryContactCall}
        </li>
      </ul>
      {inquiry.notes ? <p className="acc-note">«{inquiry.notes}»</p> : null}
      {status === "PENDING" ? <p className="acc-hint">{copy.inquiryHint}</p> : null}
      {phone || telegram ? (
        <div className="acc-actions">
          {phone ? (
            <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className="btn btn--secondary btn--md">
              <PhoneIcon />
              <span>{copy.call}</span>
            </a>
          ) : null}
          {telegram ? (
            <a href={`https://t.me/${telegram}`} target="_blank" rel="noreferrer" className="btn btn--secondary btn--md">
              <MessageIcon />
              <span>{copy.telegram}</span>
            </a>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
