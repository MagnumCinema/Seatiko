"use client";

import { useEffect, useId, useState } from "react";
import { useLocale } from "@/components/locale-provider";
import { fetchPaymentMethods, updateBookingRules, VENUE_ONLY_PAYMENTS, type PaymentMethods } from "@/lib/api";
import { getSiteCopy } from "@/lib/site-copy";

/** Largest deposit the API accepts, MDL. */
const MAX_DEPOSIT = 10_000;
const STEP = 50;

type Props = {
  venueId: string;
  /** The saved deposit (venue.deposit_amount). */
  amount: number;
  onSaved: (amount: number) => void;
};

/**
 * «Правила брони» → booking deposit (BACKEND_TASKS №41). A deposit is charged online, so the field stays
 * off with a note until the API reports an online payment provider (GET /payments/methods → deposits).
 */
export function BookingDepositRule({ venueId, amount, onSaved }: Props) {
  const { locale } = useLocale();
  const copy = getSiteCopy(locale).cabinet.rulesTab.deposit;
  const id = useId();
  const [payments, setPayments] = useState<PaymentMethods>(VENUE_ONLY_PAYMENTS);
  // What the owner typed; null = the saved amount.
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? String(amount);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<"saved" | "failed" | null>(null);

  useEffect(() => {
    let alive = true;
    fetchPaymentMethods()
      .then((m) => alive && setPayments(m))
      .catch(() => {
        /* payment at the venue: the field stays off */
      });
    return () => {
      alive = false;
    };
  }, []);

  const available = payments.deposits;
  const parsed = Number(value || "0");
  const valid = Number.isInteger(parsed) && parsed >= 0 && parsed <= MAX_DEPOSIT;
  const dirty = valid && parsed !== amount;

  function set(next: number) {
    setDraft(String(Math.min(MAX_DEPOSIT, Math.max(0, next))));
    setStatus(null);
  }

  async function save() {
    if (!dirty) return;
    setBusy(true);
    try {
      const venue = await updateBookingRules(venueId, { deposit_amount: parsed });
      onSaved(venue.deposit_amount ?? parsed);
      setDraft(null);
      setStatus("saved");
    } catch {
      setStatus("failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="owner-card rt-group rt-deposit" aria-labelledby={`${id}-title`}>
      <header className="rt-group-head">
        <span className="rt-group-icon">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="2" y="5" width="20" height="14" rx="2" />
            <path d="M2 10h20" />
            <path d="M6 15h4" />
          </svg>
        </span>
        <div>
          <h3 id={`${id}-title`}>{copy.title}</h3>
          <p>{copy.subtitle}</p>
        </div>
      </header>
      {!available ? (
        <p className="rt-hint rt-off-note rt-deposit-note" role="note">
          {copy.unavailable}
        </p>
      ) : null}
      <div className="rt-fields">
        <div className={`rt-field${available ? "" : " muted"}`}>
          <div className="rt-field-text">
            <label htmlFor={`${id}-input`} className="rt-label">
              {copy.label}
            </label>
            <p id={`${id}-hint`} className="rt-hint">
              {copy.hint}
            </p>
          </div>
          <div className="rt-control">
            <div className="rt-stepper">
              <button type="button" className="stepper-btn" aria-label={`− ${copy.label}`} disabled={!available || busy || parsed <= 0} onClick={() => set(parsed - STEP)}>
                <span aria-hidden="true">−</span>
              </button>
              <input
                id={`${id}-input`}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={value}
                disabled={!available || busy}
                aria-describedby={`${id}-hint`}
                aria-invalid={valid ? undefined : true}
                onChange={(e) => {
                  setDraft(e.target.value.replace(/\D/g, "").slice(0, 5));
                  setStatus(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void save();
                  }
                }}
              />
              <span className="rt-unit" aria-hidden="true">
                {copy.unit}
              </span>
              <button type="button" className="stepper-btn" aria-label={`+ ${copy.label}`} disabled={!available || busy || parsed >= MAX_DEPOSIT} onClick={() => set(parsed + STEP)}>
                <span aria-hidden="true">+</span>
              </button>
            </div>
          </div>
        </div>
      </div>
      {available ? (
        <div className="rt-deposit-actions">
          <button type="button" className="btn btn--primary btn--sm" disabled={!dirty || busy} onClick={() => void save()}>
            {copy.save}
          </button>
          {status ? (
            <span className={status === "saved" ? "rt-deposit-ok" : "rt-error"} role="status">
              {status === "saved" ? copy.saved : copy.failed}
            </span>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
