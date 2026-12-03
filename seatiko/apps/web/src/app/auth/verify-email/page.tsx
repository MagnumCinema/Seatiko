"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { useLocale } from "@/components/locale-provider";
import { fetchMe, getToken, redirectPathForRole, verifyEmail } from "@/lib/api";
import { apiErrorKey, apiErrorParams } from "@/lib/api-error-message";
import { usePageTitle } from "@/lib/use-document-title";
import "../../login/login.css";

// Opened from the confirmation email (BACKEND_TASKS №16): /auth/verify-email?token=…
// Works signed out too (the link may be opened on another device).

type State = { kind: "checking" } | { kind: "done"; email: string } | { kind: "error"; text: string };

export default function VerifyEmailPage() {
  usePageTitle("verifyEmail");
  const { t } = useLocale();
  const [state, setState] = useState<State>({ kind: "checking" });
  /** Where a signed-in person continues (their role's home); null when signed out. */
  const [home, setHome] = useState<string | null>(null);

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token") ?? "";
    window.history.replaceState(null, "", window.location.pathname);
    if (getToken()) {
      fetchMe()
        .then((u) => setHome(redirectPathForRole(u.role)))
        .catch(() => setHome(null));
    }
    if (!token) {
      queueMicrotask(() => setState({ kind: "error", text: t("auth.verify.missing") }));
      return;
    }
    verifyEmail(token)
      .then((res) => setState({ kind: "done", email: res.email }))
      .catch((err: unknown) => setState({ kind: "error", text: t(apiErrorKey(err), apiErrorParams(err)) }));
    // The token is read once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="auth-page login-page">
      <SiteHeader />
      <main className="login-shell">
        <div className="auth-card login-card" role="status" aria-live="polite">
          <div className="login-header">
            <h1>{t("auth.verify.title")}</h1>
            <p>
              {state.kind === "checking"
                ? t("auth.verify.checking")
                : state.kind === "done"
                  ? t("auth.verify.done", { email: state.email })
                  : state.text}
            </p>
          </div>
          {state.kind !== "checking" && (
            <Link href={home ?? (state.kind === "done" ? "/login" : "/")} className="btn btn--primary btn--md btn--block">
              {home ? t("auth.verify.to_cabinet") : state.kind === "done" ? t("auth.reset.back") : t("auth.verify.to_home")}
            </Link>
          )}
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
