"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FormEvent, Suspense, useEffect, useState, type ReactElement } from "react";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import {
  ApiError,
  appleSignIn,
  fetchAuthProviders,
  fetchMe,
  getToken,
  googleSignIn,
  login,
  logout,
  redirectPathForRole,
  register,
  telegramSignIn,
  type User,
} from "@/lib/api";
import { useLocale } from "@/components/locale-provider";
import { GoogleSignInButton } from "@/components/google-sign-in-button";
import { AppleLogo, AppleSignInButton, TelegramLogo, TelegramSignInButton, useSocialProviders } from "@/components/social-sign-in";
import { apiErrorKey, apiErrorParams, appleErrorKey, googleErrorKey, socialApiErrorKey, telegramErrorKey } from "@/lib/api-error-message";
import type { AppleResult } from "@/lib/apple-signin";
import type { TelegramAuthData } from "@/lib/telegram-login";
import { getSiteCopy } from "@/lib/site-copy";
import { usePageTitle } from "@/lib/use-document-title";
import "./login.css";

type LoginCopy = ReturnType<typeof getSiteCopy>["login"];

/** Only same-site paths are allowed after sign-in (no `//evil.com`, no absolute URLs). */
function safeNext(next: string | null): string | null {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : null;
}

function BuildingIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="4" y="2" width="16" height="20" rx="2" ry="2" />
      <path d="M9 22v-4h6v4" />
      <path d="M8 6h.01M16 6h.01M8 10h.01M16 10h.01M8 14h.01M16 14h.01" />
    </svg>
  );
}

function BellIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}

function ShieldIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </svg>
  );
}

function SpinnerIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      className="spin"
      aria-hidden="true"
    >
      <path d="M21 12a9 9 0 1 1-6.219-8.56" />
    </svg>
  );
}

const PRESET_ACCOUNTS = {
  guest: {
    email: "guest@seatiko.local",
    password: "guest123",
    role: "guest",
    target: "/account",
  },
  restaurant: {
    email: "owner@seatiko.local",
    password: "owner123",
    role: "restaurant",
    target: "/cabinet",
  },
  staff: {
    email: "staff@seatiko.local",
    password: "staff123",
    role: "staff",
    target: "/staff",
  },
  admin: {
    email: "admin@seatiko.local",
    password: "admin123",
    role: "admin",
    target: "/admin",
  },
} as const;

type PresetKey = keyof typeof PRESET_ACCOUNTS;

function UserIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

function EyeIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
      <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
      <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
      <line x1="2" y1="2" x2="22" y2="22" />
    </svg>
  );
}

function AlertIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="8" x2="12" y2="12" />
      <line x1="12" y1="16" x2="12.01" y2="16" />
    </svg>
  );
}

function InfoIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="16" x2="12" y2="12" />
      <line x1="12" y1="8" x2="12.01" y2="8" />
    </svg>
  );
}

function ArrowRightIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="5" y1="12" x2="19" y2="12" />
      <polyline points="12 5 19 12 12 19" />
    </svg>
  );
}

function ArrowLeftIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="19" y1="12" x2="5" y2="12" />
      <polyline points="12 19 5 12 12 5" />
    </svg>
  );
}

function GoogleIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M12 5c1.6 0 3 .6 4.1 1.6l3.1-3.1C17.3 1.7 14.8 1 12 1 7.4 1 3.5 3.6 1.6 7.4l3.7 2.9C6.2 7.4 8.8 5 12 5z"
      />
      <path
        fill="#4285F4"
        d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5c-.3 1.5-1.1 2.8-2.4 3.7l3.7 2.9c2.2-2 3.7-5 3.7-8.8z"
      />
      <path
        fill="#FBBC05"
        d="M5.3 14.7c-.2-.7-.4-1.5-.4-2.7s.2-2 .4-2.7L1.6 6.4C.6 8.3 0 10.1 0 12s.6 3.7 1.6 5.6l3.7-2.9z"
      />
      <path
        fill="#34A853"
        d="M12 23c3.2 0 6-1.1 8-3l-3.7-2.9c-1.1.7-2.5 1.2-4.3 1.2-3.2 0-5.8-2.4-6.7-5.3L1.6 15.9C3.5 19.7 7.4 23 12 23z"
      />
    </svg>
  );
}

function ChevronIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="6 9 12 15 18 9" />
    </svg>
  );
}

const PRESET_ICONS: Record<PresetKey, () => ReactElement> = {
  guest: UserIcon,
  restaurant: BuildingIcon,
  staff: BellIcon,
  admin: ShieldIcon,
};

function presetLabel(copy: LoginCopy, key: PresetKey): string {
  if (key === "guest") return copy.demoGuestChip;
  if (key === "restaurant") return copy.demoVenueChip;
  if (key === "staff") return copy.demoStaffChip;
  return copy.demoAdminChip;
}

/** One-click demo accounts (always shown, owner's choice) with an optional list of their logins. */
function DemoAccess({
  copy,
  title,
  busy,
  busyPreset,
  onSelect,
  withCredentials = false,
}: {
  copy: LoginCopy;
  title: string;
  busy: boolean;
  busyPreset: PresetKey | null;
  onSelect: (key: PresetKey) => void;
  withCredentials?: boolean;
}) {
  const [showCreds, setShowCreds] = useState(false);
  const keys = Object.keys(PRESET_ACCOUNTS) as PresetKey[];
  return (
    <section className="login-demo" aria-label={title}>
      <div className="login-demo-head">
        <span className="login-demo-title">{title}</span>
        {withCredentials && (
          <button
            type="button"
            className="btn btn--link btn--sm login-demo-toggle"
            aria-expanded={showCreds}
            aria-controls="login-demo-creds"
            onClick={() => setShowCreds((v) => !v)}
          >
            <span>{copy.demoCredsToggle}</span>
            <ChevronIcon />
          </button>
        )}
      </div>
      <div className="login-demo-row">
        {keys.map((key) => {
          const Icon = PRESET_ICONS[key];
          return (
            <button
              key={key}
              type="button"
              className={`chip btn-demo-chip${busyPreset === key ? " loading" : ""}`}
              disabled={busy || busyPreset !== null}
              aria-busy={busyPreset === key || undefined}
              onClick={() => onSelect(key)}
            >
              {busyPreset === key ? <SpinnerIcon /> : <Icon />}
              <span>{presetLabel(copy, key)}</span>
            </button>
          );
        })}
      </div>
      {withCredentials && showCreds && (
        <dl className="login-demo-creds" id="login-demo-creds">
          {keys.map((key) => (
            <div key={key}>
              <dt>{presetLabel(copy, key)}</dt>
              <dd>
                <code>{PRESET_ACCOUNTS[key].email}</code>
                <code>{PRESET_ACCOUNTS[key].password}</code>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { locale, t } = useLocale();
  const [googleOff, setGoogleOff] = useState(false);
  // Apple / Telegram buttons work once the server has them on; until then they say "soon".
  const social = useSocialProviders();
  const copy = getSiteCopy(locale).login;

  const [isRegisteringGuest, setIsRegisteringGuest] = useState(false);
  // `?role=restaurant` (footer "Кабинет управляющего", /business) only changes the subtitle:
  // real owners must not get the demo owner's email and password pre-filled.
  const forVenue = searchParams.get("role") === "restaurant";
  const next = safeNext(searchParams.get("next"));

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyPreset, setBusyPreset] = useState<PresetKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [socialNotice, setSocialNotice] = useState<string | null>(null);
  // Demo buttons only where the server has the demo accounts (GET /auth/providers → demo_login).
  const [demoLogin, setDemoLogin] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchAuthProviders()
      .then((p) => {
        if (alive) setDemoLogin(p.demo_login !== false);
      })
      .catch(() => {
        /* no server: no demo buttons */
      });
    return () => {
      alive = false;
    };
  }, []);

  // Active Session Detection: until it is known, show a loading card instead of
  // flashing the sign-in form for a guest who is already signed in.
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);

  useEffect(() => {
    let alive = true;
    if (!getToken()) {
      queueMicrotask(() => {
        if (alive) setCheckingSession(false);
      });
      return () => {
        alive = false;
      };
    }
    fetchMe()
      .then((u) => {
        if (alive) setCurrentUser(u);
      })
      .catch(() => {
        if (alive) setCurrentUser(null);
      })
      .finally(() => {
        if (alive) setCheckingSession(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  /** Readable message for a failed sign-in / sign-up; never a raw server code. */
  const errorText = (err: unknown) =>
    err instanceof ApiError && (err.code === "invalid_credentials" || err.code === "user_not_found")
      ? copy.invalid
      : t(apiErrorKey(err), apiErrorParams(err));

  const handleQuickDemo = async (type: PresetKey) => {
    setError(null);
    setSocialNotice(null);
    setIsRegisteringGuest(false);

    const preset = PRESET_ACCOUNTS[type];
    setEmail(preset.email);
    setPassword(preset.password);
    setBusyPreset(type);

    try {
      logout();
      const res = await login({ email: preset.email, password: preset.password });
      router.replace(next ?? redirectPathForRole(res.user.role));
    } catch (err) {
      setBusyPreset(null);
      setCurrentUser(null);
      setError(errorText(err));
    }
  };

  const handleSocialClick = (provider: string) => {
    const notice = copy.socialSoonToast.replace("{provider}", provider);
    setSocialNotice(notice);
  };

  const isPasswordValid = password.length >= 6;

  /** Google's ID token → Seatiko session (a first sign-in creates a guest account). */
  async function onGoogle(credential: string, nonce: string) {
    setBusy(true);
    setError(null);
    setSocialNotice(null);
    try {
      const res = await googleSignIn({ credential, nonce, locale, role: "guest" });
      router.replace(next ?? redirectPathForRole(res.user.role));
    } catch (err) {
      setError(t(apiErrorKey(err)));
      setBusy(false);
    }
  }

  /** Apple's identity token → Seatiko session; the name comes only on the first sign-in. */
  async function onApple(result: AppleResult) {
    setBusy(true);
    setError(null);
    setSocialNotice(null);
    try {
      const res = await appleSignIn({ credential: result.credential, nonce: result.nonce, first_name: result.firstName, last_name: result.lastName, locale, role: "guest" });
      router.replace(next ?? redirectPathForRole(res.user.role));
    } catch (err) {
      setError(t(socialApiErrorKey("apple", err)));
      setBusy(false);
    }
  }

  /** Telegram's signed fields → Seatiko session (Telegram shares no email). */
  async function onTelegram(authData: TelegramAuthData) {
    setBusy(true);
    setError(null);
    setSocialNotice(null);
    try {
      const res = await telegramSignIn({ auth_data: authData, locale, role: "guest" });
      router.replace(next ?? redirectPathForRole(res.user.role));
    } catch (err) {
      setError(t(socialApiErrorKey("telegram", err)));
      setBusy(false);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSocialNotice(null);

    const cleanEmail = email.trim();
    if (isRegisteringGuest && (!firstName.trim() || !lastName.trim())) {
      setError(copy.nameRequired);
      return;
    }
    setBusy(true);

    try {
      if (isRegisteringGuest) {
        await register({
          email: cleanEmail,
          password,
          first_name: firstName.trim(),
          last_name: lastName.trim(),
          locale,
          role: "guest",
        });
        router.replace(next ?? "/account");
      } else {
        const res = await login({ email: cleanEmail, password });
        router.replace(next ?? redirectPathForRole(res.user.role));
      }
      // Stay "busy" while the next page loads, so the form cannot be sent twice.
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  if (checkingSession) {
    return <LoginLoadingCard label={copy.loading} />;
  }

  // Active Session View
  if (currentUser) {
    const roleBadge =
      currentUser.role === "admin"
        ? copy.roleAdminBadge
        : currentUser.role === "restaurant"
        ? copy.roleRestaurantBadge
        : currentUser.role === "staff"
        ? copy.roleStaffBadge
        : copy.roleGuestBadge;

    const continueTarget = next ?? redirectPathForRole(currentUser.role);

    const continueLabel =
      currentUser.role === "admin"
        ? copy.continueToAdmin
        : currentUser.role === "restaurant"
        ? copy.continueToCabinet
        : currentUser.role === "staff"
        ? copy.continueToStaff
        : copy.continueToAccount;

    return (
      <div className="auth-card login-card">
        <div className="login-session-card">
          <div className="login-session-avatar">
            <UserIcon />
          </div>
          <div className="login-session-info">
            <span className="login-session-badge">{roleBadge}</span>
            <h1>{copy.alreadySignedIn}</h1>
            <p>
              {copy.signedInAs}{" "}
              <strong>
                {currentUser.display_name ||
                  currentUser.first_name ||
                  currentUser.email}
              </strong>
            </p>
          </div>
          <div className="login-session-actions">
            <button
              type="button"
              className="btn btn--primary btn--md btn--block"
              onClick={() => router.replace(continueTarget)}
            >
              <span>{continueLabel}</span>
              <ArrowRightIcon />
            </button>
            <button
              type="button"
              className="btn btn--secondary btn--sm btn-switch-account"
              onClick={() => {
                logout();
                setCurrentUser(null);
              }}
            >
              {copy.signOutOrSwitch}
            </button>
          </div>

          {demoLogin && (
            <div className="login-quick-switch-section">
              <DemoAccess
                copy={copy}
                title={copy.quickSwitchTitle}
                busy={busy}
                busyPreset={busyPreset}
                onSelect={(k) => void handleQuickDemo(k)}
              />
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="auth-card login-card">
      {/* Header */}
      <div className="login-header">
        <h1>
          {isRegisteringGuest
            ? copy.unifiedRegisterGuestTitle
            : copy.unifiedTitle}
        </h1>
        <p>
          {isRegisteringGuest
            ? copy.unifiedRegisterGuestBody
            : forVenue
            ? copy.venueBody
            : copy.unifiedBody}
        </p>
      </div>

      {/* Sign in with Google (opens Google's account chooser), then the providers still to come */}
      {(!isRegisteringGuest || !googleOff || social.apple || social.telegram) && (
        <>
          {isRegisteringGuest ? (
            <div className="auth-social-row auth-social-row-one">
              {!googleOff && (
                <GoogleSignInButton
                  redirect={{ role: "guest" }}
                  onCredential={(credential, nonce) => void onGoogle(credential, nonce)}
                  onUnavailable={() => setGoogleOff(true)}
                  onError={(code) => setError(t(googleErrorKey(code)))}
                >
                  <button type="button" className="btn btn--secondary btn--md btn--block auth-social-btn google auth-social-btn-wide">
                    <GoogleIcon />
                    <span>Google</span>
                  </button>
                </GoogleSignInButton>
              )}
              {social.apple && (
                <AppleSignInButton clientId={social.apple.clientId} onResult={(r) => void onApple(r)} onError={(code) => setError(t(appleErrorKey(code)))}>
                  <button type="button" className="btn btn--secondary btn--md btn--block auth-social-btn apple auth-social-btn-wide">
                    <AppleLogo />
                    <span>Apple</span>
                  </button>
                </AppleSignInButton>
              )}
              {social.telegram && (
                <TelegramSignInButton botId={social.telegram.botId} onResult={(d) => void onTelegram(d)} onError={() => setError(t(telegramErrorKey()))}>
                  <button type="button" className="btn btn--secondary btn--md btn--block auth-social-btn telegram auth-social-btn-wide">
                    <TelegramLogo />
                    <span>Telegram</span>
                  </button>
                </TelegramSignInButton>
              )}
            </div>
          ) : (
          <div className="auth-social-row">
            {googleOff ? (
              <button
                type="button"
                className="btn btn--secondary btn--md auth-social-btn google"
                onClick={() => handleSocialClick("Google")}
                aria-label={copy.authGoogle}
                title={copy.authGoogle}
              >
                <GoogleIcon />
                <span>Google</span>
              </button>
            ) : (
              <GoogleSignInButton
                redirect={{ role: "guest" }}
                onCredential={(credential, nonce) => void onGoogle(credential, nonce)}
                onUnavailable={() => setGoogleOff(true)}
                onError={(code) => setError(t(googleErrorKey(code)))}
              >
                <button type="button" className="btn btn--secondary btn--md auth-social-btn google" aria-label={copy.authGoogle} title={copy.authGoogle}>
                  <GoogleIcon />
                  <span>Google</span>
                </button>
              </GoogleSignInButton>
            )}
            {social.apple ? (
              <AppleSignInButton clientId={social.apple.clientId} onResult={(r) => void onApple(r)} onError={(code) => setError(t(appleErrorKey(code)))}>
                <button type="button" className="btn btn--secondary btn--md auth-social-btn apple" aria-label={copy.authApple} title={copy.authApple}>
                  <AppleLogo />
                  <span>Apple</span>
                </button>
              </AppleSignInButton>
            ) : (
              <button
                type="button"
                className="btn btn--secondary btn--md auth-social-btn apple"
                onClick={() => handleSocialClick("Apple")}
                aria-label={copy.authApple}
                title={copy.authApple}
              >
                <AppleLogo />
                <span>Apple</span>
              </button>
            )}
            {social.telegram ? (
              <TelegramSignInButton botId={social.telegram.botId} onResult={(d) => void onTelegram(d)} onError={() => setError(t(telegramErrorKey()))}>
                <button type="button" className="btn btn--secondary btn--md auth-social-btn telegram" aria-label={copy.authTelegram} title={copy.authTelegram}>
                  <TelegramLogo />
                  <span>Telegram</span>
                </button>
              </TelegramSignInButton>
            ) : (
              <button
                type="button"
                className="btn btn--secondary btn--md auth-social-btn telegram"
                onClick={() => handleSocialClick("Telegram")}
                aria-label={copy.authTelegram}
                title={copy.authTelegram}
              >
                <TelegramLogo />
                <span>Telegram</span>
              </button>
            )}
          </div>
          )}

          {/* Social Notice Toast */}
          {socialNotice && (
            <div className="auth-social-notice" role="status">
              <InfoIcon />
              <span>{socialNotice}</span>
              <button
                type="button"
                className="btn btn--ghost btn--sm btn--icon"
                onClick={() => setSocialNotice(null)}
                aria-label={t("common.close")}
              >
                ×
              </button>
            </div>
          )}

          {/* Divider */}
          <div className="auth-divider">
            <span>{copy.socialDivider}</span>
          </div>
        </>
      )}

      <form className="auth-form" onSubmit={(e) => void onSubmit(e)}>
        {/* Guest Registration Name Fields */}
        {isRegisteringGuest && (
          <div className="guest-names-row">
            <div className="field">
              <label htmlFor="firstName">{copy.firstName}</label>
              <input
                id="firstName"
                required
                autoComplete="given-name"
                placeholder={copy.firstName}
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="lastName">{copy.lastName}</label>
              <input
                id="lastName"
                required
                autoComplete="family-name"
                placeholder={copy.lastName}
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
              />
            </div>
          </div>
        )}

        {/* Email Field */}
        <div className="field">
          <label htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            autoComplete="email"
            required
            placeholder="name@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>

        {/* Password Field */}
        <div className="field password-field-wrap">
          <div className="field-label-row">
            <label htmlFor="password">{copy.password}</label>
            {!isRegisteringGuest && (
              <Link
                href={email.trim() ? `/reset-password?email=${encodeURIComponent(email.trim())}` : "/reset-password"}
                className="btn btn--link btn-forgot-link"
              >
                {copy.forgotPassword}
              </Link>
            )}
          </div>

          <div className="password-input-row">
            <input
              id="password"
              type={showPassword ? "text" : "password"}
              autoComplete={
                isRegisteringGuest ? "new-password" : "current-password"
              }
              required
              minLength={6}
              placeholder={copy.passwordHint}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              type="button"
              className="btn btn--ghost btn--sm btn--icon btn-password-toggle"
              onClick={() => setShowPassword(!showPassword)}
              aria-label={showPassword ? copy.hidePassword : copy.showPassword}
              title={showPassword ? copy.hidePassword : copy.showPassword}
              tabIndex={-1}
            >
              {showPassword ? <EyeOffIcon /> : <EyeIcon />}
            </button>
          </div>

          {/* Password Validation Hint on Register */}
          {isRegisteringGuest && password.length > 0 && (
            <div
              className={`password-strength-hint ${
                isPasswordValid ? "valid" : "invalid"
              }`}
            >
              <span className="password-strength-dot" aria-hidden="true" />
              <span>
                {isPasswordValid
                  ? `✓ ${copy.passwordHint}`
                  : `${copy.passwordHint} (${password.length}/6)`}
              </span>
            </div>
          )}
        </div>

        {/* Error Alert */}
        {error && (
          <div className="auth-error" role="alert">
            <AlertIcon />
            <span>{error}</span>
          </div>
        )}

        {/* Submit Action Button */}
        <button
          type="submit"
          className="btn btn--primary btn--md btn--block"
          disabled={busy}
        >
          <span>
            {busy
              ? isRegisteringGuest
                ? copy.guestRegisterBusy
                : copy.busy
              : isRegisteringGuest
              ? copy.guestRegisterAction
              : copy.action}
          </span>
          {!busy && <ArrowRightIcon />}
        </button>

      </form>

      {/* 1-Click demo accounts (4 roles) with their logins behind a toggle */}
      {!isRegisteringGuest && demoLogin && (
        <DemoAccess
          copy={copy}
          title={copy.demoTitle}
          busy={busy}
          busyPreset={busyPreset}
          onSelect={(k) => void handleQuickDemo(k)}
          withCredentials
        />
      )}

      {/* Sub Actions with Prompts Above Buttons */}
      <div className={`login-sub-actions ${isRegisteringGuest ? "single" : ""}`}>
        {isRegisteringGuest ? (
          <div className="login-sub-column single">
            <span className="login-sub-prompt">{copy.haveAccountPrompt}</span>
            <button
              type="button"
              className="btn btn--secondary btn--sm btn-sub-action"
              onClick={() => {
                setIsRegisteringGuest(false);
                setError(null);
                setSocialNotice(null);
              }}
            >
              <ArrowLeftIcon />
              <span>{copy.haveAccountLink}</span>
            </button>
          </div>
        ) : (
          <>
            <div className="login-sub-column">
              <span className="login-sub-prompt">{copy.newGuestPrompt}</span>
              <button
                type="button"
                className="btn btn--secondary btn--sm btn-sub-action"
                onClick={() => {
                  setIsRegisteringGuest(true);
                  setError(null);
                  setSocialNotice(null);
                }}
              >
                <UserIcon />
                <span>{copy.newGuestLink}</span>
              </button>
            </div>
            <div className="login-sub-column">
              <span className="login-sub-prompt">{copy.venuePrompt}</span>
              <Link
                href="/register"
                className="btn btn--secondary btn--sm btn-sub-action"
              >
                <BuildingIcon />
                <span>{copy.venueRegisterLink}</span>
              </Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function LoginLoadingCard({ label }: { label: string }) {
  return (
    <div className="auth-card login-card login-card-loading" role="status" aria-live="polite">
      <SpinnerIcon />
      <span>{label}</span>
    </div>
  );
}

export default function LoginPage() {
  usePageTitle("login");
  const { locale } = useLocale();
  const copy = getSiteCopy(locale).login;

  return (
    <div className="auth-page login-page">
      <SiteHeader />
      <main className="login-shell">
        <Suspense fallback={<LoginLoadingCard label={copy.loading} />}>
          <LoginForm />
        </Suspense>
      </main>
      <SiteFooter />
    </div>
  );
}
