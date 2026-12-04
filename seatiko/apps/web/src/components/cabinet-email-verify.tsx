"use client";

import Link from "next/link";
import { useState } from "react";
import { useLocale } from "@/components/locale-provider";
import { sendEmailVerification, type User } from "@/lib/api";
import { apiErrorKey, apiErrorParams } from "@/lib/api-error-message";

/**
 * Owner whose email is not confirmed yet (BACKEND_TASKS №16): the venue cannot be sent to
 * review until the emailed link is opened. "Send again" asks for a new link.
 */
export function CabinetEmailVerify({ user }: { user: User }) {
  const { t } = useLocale();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  if (user.role !== "restaurant" || user.email_verified !== false) return null;

  async function resend() {
    setBusy(true);
    try {
      await sendEmailVerification();
      setNote(t("cabinet.verify.sent"));
    } catch (err) {
      setNote(t(apiErrorKey(err), apiErrorParams(err)));
    } finally {
      setBusy(false);
    }
  }

  // Signed up with Telegram (or Apple without an email): an address comes first.
  if (user.has_email === false)
    return (
      <div className="owner-notice owner-verify" role="status">
        <span aria-hidden="true">@</span>
        <p>
          <strong>{t("cabinet.verify.no_email_title")}</strong> {t("cabinet.verify.no_email_body")}
        </p>
        <Link href="/account" className="owner-verify-btn">
          {t("cabinet.verify.add_email")}
        </Link>
      </div>
    );

  return (
    <div className="owner-notice owner-verify" role="status" aria-live="polite">
      <span aria-hidden="true">@</span>
      <p>
        <strong>{t("cabinet.verify.title")}</strong> {t("cabinet.verify.body", { email: user.email })}
        {note && <em className="owner-verify-note"> {note}</em>}
      </p>
      <button type="button" className="owner-verify-btn" onClick={() => void resend()} disabled={busy}>
        {t("cabinet.verify.resend")}
      </button>
    </div>
  );
}
