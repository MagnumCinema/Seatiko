"use client";

import { useCallback, useEffect, useState } from "react";
import { CabinetConfirmDialog } from "@/components/cabinet-confirm-dialog";
import { useLocale } from "@/components/locale-provider";
import {
  ApiError,
  cancelOwnershipTransfer,
  listOwnershipTransfers,
  offerOwnershipTransfer,
  type OwnershipTransfer,
  type VenueApplication,
} from "@/lib/api";
import { getSiteCopy } from "@/lib/site-copy";

const fill = (template: string, values: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);

const INTL: Record<string, string> = { ru: "ru-RU", en: "en-GB", ro: "ro-RO" };

type Keep = "co_owner" | "";

/**
 * «Владение заведением» in the profile tab (BACKEND_TASKS №21): the owner offers the venue to another
 * Seatiko account and stays as a co-owner or leaves; a pending offer can be withdrawn.
 */
export function CabinetOwnership({
  application,
  onNotice,
  onActivityChange,
}: {
  application: VenueApplication;
  onNotice: (text: string, tone?: "success" | "error") => void;
  onActivityChange: () => void;
}) {
  const { locale } = useLocale();
  const t = getSiteCopy(locale).ownership;
  const [transfers, setTransfers] = useState<OwnershipTransfer[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [email, setEmail] = useState("");
  const [keep, setKeep] = useState<Keep>("co_owner");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setTransfers(await listOwnershipTransfers(application.id));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [application.id]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const when = (iso: string) => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? iso : date.toLocaleString(INTL[locale] ?? "ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  };

  const pending = transfers?.find((item) => item.status === "PENDING");
  const past = (transfers ?? []).filter((item) => item.status !== "PENDING").slice(0, 5);
  const address = email.trim();
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address);

  async function offer() {
    if (busy) return;
    setBusy(true);
    try {
      const created = await offerOwnershipTransfer(application.id, address, keep);
      setTransfers((current) => [created, ...(current ?? [])]);
      setEmail("");
      onActivityChange();
      onNotice(t.offered);
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "";
      onNotice(
        code === "user_not_found" ? t.errorNotFound : code === "already_owner" ? t.errorSelf : code === "transfer_pending" ? t.errorPending : t.errorGeneric,
        "error",
      );
      if (code === "transfer_pending") void load();
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  async function cancel(transfer: OwnershipTransfer) {
    if (busy) return;
    setBusy(true);
    try {
      const updated = await cancelOwnershipTransfer(application.id, transfer.id);
      setTransfers((current) => (current ?? []).map((item) => (item.id === updated.id ? updated : item)));
      onActivityChange();
      onNotice(t.cancelled);
    } catch {
      onNotice(t.errorGeneric, "error");
      void load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="owner-card vp-ownership" aria-labelledby="vp-ownership-title">
      <div>
        <h3 id="vp-ownership-title">{t.title}</h3>
        <p className="vp-muted">{t.hint}</p>
      </div>

      {failed && <p className="vp-muted">{t.errorLoad}</p>}

      {pending ? (
        <div className="vp-ownership-pending" role="status">
          <div>
            <strong>{t.pendingTitle}</strong>
            <p>
              {fill(t.pendingText, { name: pending.to.name, email: pending.to.email, date: when(pending.created_at) })}{" "}
              {pending.keep_role ? t.keepCoOwnerShort : t.keepLeaveShort}
            </p>
          </div>
          <button type="button" className="btn btn--secondary btn--md vp-nowrap" disabled={busy} onClick={() => void cancel(pending)}>
            {t.cancelOffer}
          </button>
        </div>
      ) : (
        transfers !== null && (
          <form
            className="vp-ownership-form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (validEmail) setConfirming(true);
            }}
          >
            <div className="field">
              <label htmlFor="vp-ownership-email">{t.emailLabel}</label>
              <input
                id="vp-ownership-email"
                type="email"
                inputMode="email"
                autoComplete="off"
                placeholder={t.emailPlaceholder}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
            <fieldset className="vp-ownership-keep">
              <legend>{t.keepLabel}</legend>
              {(
                [
                  ["co_owner", t.keepCoOwner],
                  ["", t.keepLeave],
                ] as const
              ).map(([value, label]) => (
                <label key={value || "leave"}>
                  <input type="radio" name="vp-ownership-keep" checked={keep === value} onChange={() => setKeep(value)} />
                  <span>{label}</span>
                </label>
              ))}
            </fieldset>
            <div>
              <button type="submit" className="btn btn--danger-outline btn--md vp-nowrap" disabled={busy || !validEmail}>
                {t.offer}
              </button>
            </div>
          </form>
        )
      )}

      {past.length > 0 && (
        <div className="vp-ownership-history">
          <small>{t.historyTitle}</small>
          <ul>
            {past.map((item) => (
              <li key={item.id}>
                <span>
                  {item.to.name} ({item.to.email})
                </span>
                <span className="vp-muted">
                  {(t.status as Record<string, string>)[item.status] ?? item.status} · {when(item.decided_at ?? item.created_at)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <CabinetConfirmDialog
        open={confirming}
        tone="warning"
        title={t.confirmTitle}
        text={fill(t.confirmText, { email: address, keep: keep ? t.keepCoOwnerShort : t.keepLeaveShort })}
        confirmLabel={t.confirmOffer}
        cancelLabel={t.cancel}
        busy={busy}
        onConfirm={() => void offer()}
        onCancel={() => setConfirming(false)}
      />
    </section>
  );
}
