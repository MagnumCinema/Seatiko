"use client";

import "@/app/catalog.css";
import "./account.css";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { GuestProfile } from "@/components/guest-profile";
import { OwnershipOffers } from "@/components/ownership-offers";
import { useLocale } from "@/components/locale-provider";
import { usePageTitle } from "@/lib/use-document-title";
import { Button, ButtonLink } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast-provider";
import { getAccountCopy } from "@/lib/account-copy";
import { ApiError, fetchMe, getToken, login, logout, type User } from "@/lib/api";
import { UserIcon } from "@/components/account/account-icons";

type AuthState = { status: "loading" } | { status: "anon" } | { status: "error" } | { status: "user"; user: User };

export default function AccountPage() {
  usePageTitle("account");
  const router = useRouter();
  const { locale } = useLocale();
  const copy = getAccountCopy(locale);
  const toast = useToast();
  const [auth, setAuth] = useState<AuthState>({ status: "loading" });
  const [demoBusy, setDemoBusy] = useState(false);

  const load = useCallback(() => {
    let alive = true;
    queueMicrotask(() => {
      if (!getToken()) {
        if (alive) setAuth({ status: "anon" });
        return;
      }
      if (alive) setAuth({ status: "loading" });
      fetchMe()
        .then((user) => alive && setAuth({ status: "user", user }))
        // An expired session is "signed out"; a network or server error is not.
        .catch((error) => {
          if (!alive) return;
          setAuth(error instanceof ApiError && (error.status === 401 || error.status === 403) ? { status: "anon" } : { status: "error" });
        });
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => load(), [load]);

  async function quickDemo() {
    setDemoBusy(true);
    try {
      const res = await login({ email: "guest@seatiko.local", password: "guest123" });
      setAuth({ status: "user", user: res.user });
      toast.show({ message: copy.demoToast, tone: "success" });
    } catch {
      router.push("/login?next=/account");
    } finally {
      setDemoBusy(false);
    }
  }

  return (
    <div className="account-page">
      <SiteHeader />
      <main className="account-main">
        {auth.status === "loading" ? (
          <div className="acc-page-skeleton" aria-busy="true" aria-label={copy.loading}>
            <div className="acc-skeleton acc-skeleton-hero" />
            <div className="acc-skeleton acc-skeleton-tabs" />
            <div className="acc-skeleton acc-skeleton-panel" />
          </div>
        ) : auth.status === "error" ? (
          <div className="guest-auth-welcome-card" role="alert">
            <h2>{copy.loadError}</h2>
            <p className="guest-welcome-lead">{copy.loadErrorHint}</p>
            <div className="guest-welcome-actions">
              <Button variant="primary" size="md" onClick={load}>
                {copy.retry}
              </Button>
            </div>
          </div>
        ) : auth.status === "anon" ? (
          <div className="guest-auth-welcome-card">
            <div className="guest-welcome-avatar">
              <UserIcon />
            </div>
            <h2>{copy.welcomeTitle}</h2>
            <p className="guest-welcome-lead">{copy.welcomeLead}</p>
            <div className="guest-welcome-actions acc-welcome-actions">
              <ButtonLink href="/login?next=/account" variant="primary" size="md">
                {copy.signInButton}
              </ButtonLink>
              <Button variant="secondary" size="md" loading={demoBusy} onClick={() => void quickDemo()}>
                {copy.quickDemoButton}
              </Button>
              <ButtonLink href="/book" variant="link">
                {copy.browseWithoutAuth}
              </ButtonLink>
            </div>
          </div>
        ) : (
          <>
            <OwnershipOffers onToast={(message) => toast.show({ message })} />
            <GuestProfile
              key={auth.user.id}
              user={auth.user}
              onUserUpdated={(user) => setAuth({ status: "user", user })}
              onLogout={() => {
                logout();
                setAuth({ status: "anon" });
                toast.show({ message: copy.loggedOut });
              }}
            />
          </>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
