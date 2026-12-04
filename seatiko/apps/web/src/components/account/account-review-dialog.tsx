"use client";

import { useId, useState } from "react";
import { useLocale } from "@/components/locale-provider";
import { Button } from "@/components/ui/button";
import { ModalBody, ModalFooter, ModalHeader, ModalShell } from "@/components/ui/modal-shell";
import { ApiError, createVenueReview, type VenueReview } from "@/lib/api";
import { fill, getAccountCopy } from "@/lib/account-copy";
import type { GuestReservation } from "@/lib/account-bookings";
import { StarIcon } from "@/components/account/account-icons";

const TEXT_MAX = 2000;

export function ReviewDialog({
  res,
  venueName,
  onClose,
  onSaved,
}: {
  res: GuestReservation | null;
  venueName: string;
  onClose: () => void;
  onSaved: (review: VenueReview) => void;
}) {
  const titleId = useId();
  if (!res) return <ModalShell open={false} onClose={onClose}>{null}</ModalShell>;

  return (
    <ModalShell open onClose={onClose} size="sm" labelledBy={titleId} closeOnBackdrop>
      <ReviewForm key={res.id} res={res} venueName={venueName} titleId={titleId} onClose={onClose} onSaved={onSaved} />
    </ModalShell>
  );
}

function ReviewForm({
  res,
  venueName,
  titleId,
  onClose,
  onSaved,
}: {
  res: GuestReservation;
  venueName: string;
  titleId: string;
  onClose: () => void;
  onSaved: (review: VenueReview) => void;
}) {
  const { locale } = useLocale();
  const copy = getAccountCopy(locale);
  const [rating, setRating] = useState(0);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (rating < 1 || rating > 5 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const review = await createVenueReview(res.venue_id, {
        reservation_id: res.id,
        rating,
        text: text.trim() || undefined,
        lang: locale,
      });
      onSaved(review);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "";
      setError(code === "review_exists" ? copy.reviewExists : copy.reviewFailed);
      setBusy(false);
    }
  }

  return (
    <>
      <ModalHeader
        title={copy.reviewTitle}
        titleId={titleId}
        kicker={venueName}
        subtitle={copy.reviewLead}
        onClose={busy ? undefined : onClose}
      />
      <ModalBody>
        <div className="acc-review-form">
          <div className="acc-review-field">
            <span className="acc-review-label" id={`${titleId}-rating`}>
              {copy.reviewRating}
            </span>
            <div className="acc-star-row" role="radiogroup" aria-labelledby={`${titleId}-rating`}>
              {[1, 2, 3, 4, 5].map((n) => {
                const active = n <= rating;
                return (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={rating === n}
                    aria-label={fill(copy.reviewStar, { n })}
                    className={`acc-star${active ? " is-on" : ""}`}
                    disabled={busy}
                    onClick={() => setRating(n)}
                  >
                    <StarIcon filled={active} size={28} />
                  </button>
                );
              })}
            </div>
          </div>
          <div className="acc-review-field">
            <label className="acc-review-label" htmlFor={`${titleId}-text`}>
              {copy.reviewText} <span className="acc-review-optional">({copy.reviewTextOptional})</span>
            </label>
            <textarea
              id={`${titleId}-text`}
              className="acc-review-text"
              rows={4}
              maxLength={TEXT_MAX}
              value={text}
              disabled={busy}
              onChange={(e) => setText(e.target.value)}
            />
            <span className="acc-review-count">
              {text.length}/{TEXT_MAX}
            </span>
          </div>
          {error ? <p className="acc-review-error">{error}</p> : null}
        </div>
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" size="md" disabled={busy} onClick={onClose}>
          {copy.cancelAction}
        </Button>
        <Button variant="primary" size="md" loading={busy} disabled={rating < 1} onClick={() => void submit()}>
          {copy.reviewSubmit}
        </Button>
      </ModalFooter>
    </>
  );
}

/** Read-only stars + text after the guest has already reviewed this visit. */
export function BookingReviewCard({ review }: { review: VenueReview }) {
  const { locale } = useLocale();
  const copy = getAccountCopy(locale);
  const rating = Math.max(0, Math.min(5, Math.round(review.rating)));
  return (
    <div className="acc-review-card">
      <div className="acc-review-card-top">
        <span className="acc-kicker">{copy.yourReview}</span>
        <span className="acc-star-row is-static" aria-label={fill(copy.reviewStar, { n: rating })}>
          {[1, 2, 3, 4, 5].map((n) => (
            <StarIcon key={n} filled={n <= rating} size={16} />
          ))}
        </span>
      </div>
      {review.text?.trim() ? <p className="acc-review-card-text">«{review.text.trim()}»</p> : null}
    </div>
  );
}
