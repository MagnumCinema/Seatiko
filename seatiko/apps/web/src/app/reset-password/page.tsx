"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FormEvent, Suspense, useEffect, useState } from "react";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { useLocale } from "@/components/locale-provider";
import { forgotPassword, redirectPathForRole, resetPassword } from "@/lib/api";
import { apiErrorKey, apiErrorParams } from "@/lib/api-error-message";
import { ApiError } from "@/lib/api";
import { usePageTitle } from "@/lib/use-document-title";
import "../login/login.css";

// Password reset (BACKEND_TASKS №13): without a token, ask for the email and send a link;
// with ?token= from that email, set the new password and sign in.

const PASSWORD_MAX = 72;

function ResetForm() {
  const router = useRouter();
  const params = useSearchParams();
  const { t } = useLocale();
  const [token, setToken] = useState(() => params.get("token") ?? "");
  const [email, setEmail] = useState(() => params.get("email") ?? "");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [linkDead, setLinkDead] = useState(false);

  // Keep the token out of the address bar and the history once it is read.
  useEffect(() => {
    if (params.get("token")) window.history.replaceState(null, "", "/reset-password");
  }, [params]);

  async function onRequest(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await forgotPassword(email.trim());
      setSentTo(email.trim());
    } catch (err) {
      setError(t(apiErrorKey(err), apiErrorParams(err)));
    } finally {
      setBusy(false);
    }
  }

  async function onReset(e: FormEvent) {
    e.preventDefault();
    if (password.length < 6) {
      setError(t("auth.reset.too_short"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await resetPassword(token, password);
      router.replace(redirectPathForRole(res.user.role));
    } catch (err) {
      setError(t(apiErrorKey(err), apiErrorParams(err)));
      if (err instanceof ApiError && err.code.startsWith("token_")) setLinkDead(true);
      setBusy(false);
    }
  }

  return (
    <div className="auth-card login-card">
      <div className="login-header">
        <h1>{t("auth.reset.title")}</h1>
        <p>{token ? t("auth.reset.new_body") : t("auth.reset.request_body")}</p>
      </div>

      {token ? (
        <form className="auth-form" onSubmit={onReset} noValidate>
          <div className="field">
            <label htmlFor="new-password">{t("auth.reset.new_password")}</label>
            <input
              id="new-password"
              type="password"
              autoComplete="new-password"
              maxLength={PASSWORD_MAX}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={linkDead}
            />
          </div>
          {error && (
            <div className="auth-error" role="alert">
              <span>{error}</span>
            </div>
          )}
          {linkDead ? (
            <button
              type="button"
              className="btn btn--primary btn--md btn--block"
              onClick={() => {
                setToken("");
                setError(null);
                setLinkDead(false);
              }}
            >
              {t("auth.reset.request_new")}
            </button>
          ) : (
            <button type="submit" className="btn btn--primary btn--md btn--block" disabled={busy}>
              {busy ? t("auth.reset.saving") : t("auth.reset.save")}
            </button>
          )}
        </form>
      ) : sentTo ? (
        <div className="login-forgot-hint" role="status">
          <span>{t("auth.reset.sent", { email: sentTo })}</span>
        </div>
      ) : (
        <form className="auth-form" onSubmit={onRequest}>
          <div className="field">
            <label htmlFor="reset-email">Email</label>
            <input id="reset-email" type="email" autoComplete="email" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          {error && (
            <div className="auth-error" role="alert">
              <span>{error}</span>
            </div>
          )}
          <button type="submit" className="btn btn--primary btn--md btn--block" disabled={busy || !email.trim()}>
            {busy ? t("auth.reset.sending") : t("auth.reset.send")}
          </button>
        </form>
      )}

      <div className="login-sub-actions single">
        <Link href="/login" className="btn btn--link btn--sm">
          {t("auth.reset.back")}
        </Link>
      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  usePageTitle("resetPassword");
  return (
    <div className="auth-page login-page">
      <SiteHeader />
      <main className="login-shell">
        <Suspense fallback={null}>
          <ResetForm />
        </Suspense>
      </main>
      <SiteFooter />
    </div>
  );
}
