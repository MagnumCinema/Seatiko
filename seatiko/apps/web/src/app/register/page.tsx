"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { useLocale } from "@/components/locale-provider";
import { Button } from "@/components/ui/button";
import { ModalBody, ModalFooter, ModalHeader, ModalShell } from "@/components/ui/modal-shell";
import {
  ApiError,
  appleSignIn,
  fetchMe,
  getToken,
  googleSignIn,
  logout,
  register,
  redirectPathForRole,
  telegramSignIn,
  type User,
} from "@/lib/api";
import { GoogleLogo, GoogleSignInButton } from "@/components/google-sign-in-button";
import { AppleLogo, AppleSignInButton, TelegramLogo, TelegramSignInButton, useSocialProviders } from "@/components/social-sign-in";
import type { AppleResult } from "@/lib/apple-signin";
import type { TelegramAuthData } from "@/lib/telegram-login";
import { apiErrorKey, appleErrorKey, googleErrorKey, socialApiErrorKey, telegramErrorKey } from "@/lib/api-error-message";
import { getSiteCopy } from "@/lib/site-copy";
import { usePageTitle } from "@/lib/use-document-title";
import { LEGAL_DOCS, TERMS_VERSION } from "@/lib/legal-content";
import {
  NAME_MAX,
  EMAIL_MAX,
  PASSWORD_MAX,
  PASSWORD_MIN,
  passwordStrength,
  validateOwnerForm,
  type OwnerField,
  type OwnerForm,
} from "@/lib/owner-register";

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

function ShieldCheckIcon() {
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
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <polyline points="9 12 11 14 15 10" />
    </svg>
  );
}

function ClockIcon() {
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
      <polyline points="12 6 12 12 16 14" />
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

function BuildingIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="4" y="2" width="16" height="20" rx="2" ry="2" />
      <path d="M9 22v-4h6v4" />
      <path d="M8 6h.01" />
      <path d="M16 6h.01" />
      <path d="M8 10h.01" />
      <path d="M16 10h.01" />
      <path d="M8 14h.01" />
      <path d="M16 14h.01" />
    </svg>
  );
}

function UserIcon() {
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
      <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

type SessionState = "checking" | "none" | "ready";
type LegalDocKey = "terms" | "privacy";
type SubmitError = { kind: "taken" } | { kind: "text"; text: string };

const subscribeNothing = () => () => {};

const FIELD_ORDER: OwnerField[] = ["first_name", "last_name", "email", "password"];

export default function RegisterPage() {
  usePageTitle("register");
  const router = useRouter();
  const { locale, t } = useLocale();
  const site = getSiteCopy(locale);
  const copy = site.register;
  const [googleOff, setGoogleOff] = useState(false);
  // Apple / Telegram buttons only when the server has them on.
  const social = useSocialProviders();
  const [form, setForm] = useState<OwnerForm>({
    email: "",
    password: "",
    first_name: "",
    last_name: "",
  });
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SubmitError | null>(null);
  /** Field errors appear after the first submit, then follow the input as it changes. */
  const [submitted, setSubmitted] = useState(false);
  const [legalDoc, setLegalDoc] = useState<LegalDocKey | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  // Active session: while /me answers, the card shows a placeholder instead of a form that jumps.
  // The token lives in the browser, so the server render (null) is "checking" as well.
  const hasToken = useSyncExternalStore(subscribeNothing, () => Boolean(getToken()), () => null);
  const [lookup, setLookup] = useState<{ done: boolean; user: User | null }>({ done: false, user: null });
  const currentUser = hasToken === null ? null : lookup.user;
  const session: SessionState =
    hasToken === null || (hasToken && !lookup.done) ? "checking" : currentUser ? "ready" : "none";

  useEffect(() => {
    if (!hasToken) return;
    let alive = true;
    fetchMe()
      .then((u) => {
        if (alive) setLookup({ done: true, user: u });
      })
      .catch(() => {
        if (alive) setLookup({ done: true, user: null });
      });
    return () => {
      alive = false;
    };
  }, [hasToken]);

  const fieldErrors = submitted ? validateOwnerForm(form) : {};
  const fieldMessage: Record<string, string> = {
    first_required: copy.errFirst,
    last_required: copy.errLast,
    email_required: copy.errEmailEmpty,
    email_invalid: copy.errEmail,
    password_short: copy.errPassword,
  };

  function update(field: OwnerField, value: string) {
    setError(null);
    setForm((current) => ({ ...current, [field]: value }));
  }

  function signOut() {
    logout();
    setLookup({ done: true, user: null });
    setError(null);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setSubmitted(true);
    const errors = validateOwnerForm(form);
    const firstInvalid = FIELD_ORDER.find((field) => errors[field]);
    if (firstInvalid) {
      formRef.current?.querySelector<HTMLInputElement>(`#${firstInvalid}`)?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await register({
        email: form.email.trim(),
        password: form.password,
        first_name: form.first_name.trim(),
        last_name: form.last_name.trim(),
        locale,
        role: "restaurant",
        terms_accepted: true,
        terms_version: TERMS_VERSION,
      });
      router.replace("/cabinet");
    } catch (err) {
      if (err instanceof ApiError && err.code === "email_taken") setError({ kind: "taken" });
      else if (err instanceof ApiError && (err.code === "rate_limited" || err.code === "too_many_attempts")) setError({ kind: "text", text: copy.rateLimited });
      else setError({ kind: "text", text: err instanceof ApiError || err instanceof TypeError ? t(apiErrorKey(err)) : copy.failed });
      setBusy(false);
    }
  }

  /** Owner sign-up with Google: a new account is a restaurant owner; an existing one keeps its role. */
  async function onGoogle(credential: string, nonce: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await googleSignIn({ credential, nonce, locale, role: "restaurant" });
      if (res.user.role === "restaurant") {
        router.replace("/cabinet");
        return;
      }
      // An existing guest / staff / admin account keeps its role: show who is signed in.
      setLookup({ done: true, user: res.user });
    } catch (err) {
      setError({ kind: "text", text: t(apiErrorKey(err)) });
    } finally {
      setBusy(false);
    }
  }

  /** A provider's session for the owner sign-up: a new account is a restaurant owner. */
  async function afterSocial(signIn: () => Promise<{ user: User }>, provider: "apple" | "telegram") {
    setBusy(true);
    setError(null);
    try {
      const res = await signIn();
      if (res.user.role === "restaurant") {
        router.replace("/cabinet");
        return;
      }
      // An existing guest / staff / admin account keeps its role: show who is signed in.
      setLookup({ done: true, user: res.user });
    } catch (err) {
      setError({ kind: "text", text: t(socialApiErrorKey(provider, err)) });
    } finally {
      setBusy(false);
    }
  }

  const onApple = (r: AppleResult) =>
    afterSocial(
      () => appleSignIn({ credential: r.credential, nonce: r.nonce, first_name: r.firstName, last_name: r.lastName, locale, role: "restaurant" }),
      "apple",
    );
  const onTelegram = (authData: TelegramAuthData) =>
    afterSocial(() => telegramSignIn({ auth_data: authData, locale, role: "restaurant" }), "telegram");

  const strength = passwordStrength(form.password);
  const userName = currentUser
    ? currentUser.display_name ||
      `${currentUser.first_name ?? ""} ${currentUser.last_name ?? ""}`.trim() ||
      currentUser.email
    : "";
  const legalParts = copy.legal.split(/(\{terms\}|\{privacy\})/);
  const legal = legalDoc ? LEGAL_DOCS[locale][legalDoc] : null;

  function fieldProps(field: OwnerField) {
    const message = fieldErrors[field] ? fieldMessage[fieldErrors[field]] : null;
    return {
      message,
      input: {
        id: field,
        name: field,
        value: form[field],
        "aria-invalid": message ? true : undefined,
        "aria-describedby": message ? `${field}-error` : field === "password" ? "password-hint" : undefined,
        onChange: (e: React.ChangeEvent<HTMLInputElement>) => update(field, e.target.value),
      },
    };
  }
  const first = fieldProps("first_name");
  const last = fieldProps("last_name");
  const email = fieldProps("email");
  const password = fieldProps("password");

  function renderSession(user: User) {
    const owner = user.role === "restaurant";
    const admin = user.role === "admin";
    const badge = owner
      ? copy.roleRestaurant
      : admin
        ? copy.roleAdmin
        : user.role === "staff"
          ? copy.roleStaff
          : copy.roleGuest;
    const title = owner
      ? copy.alreadyLoggedInOwner
      : admin
        ? copy.alreadyLoggedInAdmin
        : user.role === "staff"
          ? copy.alreadyLoggedInStaff
          : copy.alreadyLoggedInGuest;
    return (
      <div className="owner-session-active">
        <div className="owner-session-badge">
          {owner || admin ? <BuildingIcon /> : <UserIcon />}
          <span>{badge}</span>
        </div>
        <h2>{title}</h2>
        <p className="owner-session-user">
          <strong>{userName}</strong>
          {userName !== user.email ? <span>{user.email}</span> : null}
        </p>
        {!owner && !admin ? <p className="owner-session-hint">{copy.otherRoleHint}</p> : null}
        <div className="owner-session-actions">
          {owner || admin ? (
            <>
              <Button
                variant="primary"
                size="md"
                block
                rightIcon={<ArrowRightIcon />}
                onClick={() => router.replace(redirectPathForRole(user.role))}
              >
                {owner ? copy.continueToCabinet : copy.continueToAdmin}
              </Button>
              <Button variant="secondary" size="md" block onClick={signOut}>
                {copy.switchAccount}
              </Button>
            </>
          ) : (
            <>
              <Button variant="primary" size="md" block onClick={signOut}>
                {copy.signOutToRegister}
              </Button>
              <Button
                variant="secondary"
                size="md"
                block
                onClick={() => router.push(redirectPathForRole(user.role))}
              >
                {user.role === "staff" ? copy.toStaffPanel : copy.toGuestProfile}
              </Button>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="auth-page owner-register-page">
      <SiteHeader />
      <main className="owner-register-shell">
        <section className="owner-register-story owner-register-intro">
          <span className="owner-kicker">
            <span className="owner-kicker-dot" aria-hidden="true" />
            {copy.kicker}
          </span>
          <h1>{copy.title}</h1>
          <p>{copy.body}</p>
        </section>

        <section className="owner-register-story owner-register-details" aria-label={copy.stepsLabel}>
          <ol className="owner-register-steps">
            {copy.steps.map((step, index) => (
              <li key={step}>
                <span>{String(index + 1).padStart(2, "0")}</span>
                <p>{step}</p>
              </li>
            ))}
          </ol>

          <div className="owner-register-trust">
            <div className="owner-trust-badge">
              <ClockIcon />
              <strong>{copy.review}</strong>
            </div>
            <div className="owner-trust-badge">
              <ShieldCheckIcon />
              <span>{copy.free}</span>
            </div>
          </div>

          <div className="owner-register-more">
            <span>{copy.learnMorePrompt}</span>
            <Link href="/business" className="owner-more-link">
              {copy.learnMoreLink}
            </Link>
          </div>
        </section>

        <section className="auth-card owner-register-card" aria-busy={session === "checking" || undefined}>
          {session === "checking" ? (
            <div className="owner-register-skeleton" aria-label={copy.checking}>
              <span className="sk sk--kicker" />
              <span className="sk sk--title" />
              <span className="sk sk--line" />
              <span className="sk sk--field" />
              <span className="sk sk--field" />
              <span className="sk sk--field" />
              <span className="sk sk--button" />
            </div>
          ) : session === "ready" && currentUser ? (
            renderSession(currentUser)
          ) : (
            <>
              <span className="owner-kicker">
                <span className="owner-kicker-dot" aria-hidden="true" />
                {copy.account}
              </span>
              <h2>{copy.connect}</h2>
              <p>{copy.intro}</p>

              {(!googleOff || social.apple || social.telegram) && (
                <>
                  <div className="auth-social-stack">
                    {!googleOff && (
                      <GoogleSignInButton
                        redirect={{ role: "restaurant" }}
                        onCredential={(credential, nonce) => void onGoogle(credential, nonce)}
                        onUnavailable={() => setGoogleOff(true)}
                        onError={(code) => setError({ kind: "text", text: t(googleErrorKey(code)) })}
                      >
                        <button type="button" className="btn btn--secondary btn--md btn--block auth-social-btn google auth-social-btn-wide">
                          <GoogleLogo />
                          <span>{t("google.continue")}</span>
                        </button>
                      </GoogleSignInButton>
                    )}
                    {social.apple && (
                      <AppleSignInButton clientId={social.apple.clientId} onResult={(r) => void onApple(r)} onError={(code) => setError({ kind: "text", text: t(appleErrorKey(code)) })}>
                        <button type="button" className="btn btn--secondary btn--md btn--block auth-social-btn apple auth-social-btn-wide">
                          <AppleLogo />
                          <span>{t("apple.continue")}</span>
                        </button>
                      </AppleSignInButton>
                    )}
                    {social.telegram && (
                      <TelegramSignInButton botId={social.telegram.botId} onResult={(d) => void onTelegram(d)} onError={() => setError({ kind: "text", text: t(telegramErrorKey()) })}>
                        <button type="button" className="btn btn--secondary btn--md btn--block auth-social-btn telegram auth-social-btn-wide">
                          <TelegramLogo />
                          <span>{t("telegram.continue")}</span>
                        </button>
                      </TelegramSignInButton>
                    )}
                  </div>
                  <div className="auth-divider">
                    <span>{t("auth.or")}</span>
                  </div>
                </>
              )}

              <form ref={formRef} className="auth-form" noValidate onSubmit={(e) => void onSubmit(e)}>
                <div className="owner-form-row">
                  <div className={`field${first.message ? " has-error" : ""}`}>
                    <label htmlFor="first_name">{copy.first}</label>
                    <input {...first.input} autoComplete="given-name" maxLength={NAME_MAX} />
                    {first.message ? <span id="first_name-error" className="owner-field-error">{first.message}</span> : null}
                  </div>
                  <div className={`field${last.message ? " has-error" : ""}`}>
                    <label htmlFor="last_name">{copy.last}</label>
                    <input {...last.input} autoComplete="family-name" maxLength={NAME_MAX} />
                    {last.message ? <span id="last_name-error" className="owner-field-error">{last.message}</span> : null}
                  </div>
                </div>
                <div className={`field${email.message ? " has-error" : ""}`}>
                  <label htmlFor="email">{copy.email}</label>
                  <input
                    {...email.input}
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={EMAIL_MAX}
                    placeholder="owner@restaurant.md"
                  />
                  {email.message ? <span id="email-error" className="owner-field-error">{email.message}</span> : null}
                </div>
                <div className={`field password-field-wrap${password.message ? " has-error" : ""}`}>
                  <label htmlFor="password">{copy.password}</label>
                  <div className="password-input-row">
                    <input
                      {...password.input}
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      maxLength={PASSWORD_MAX}
                      placeholder={copy.passwordHint}
                    />
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm btn--icon btn-password-toggle"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? copy.hidePassword : copy.showPassword}
                      aria-pressed={showPassword}
                      title={showPassword ? copy.hidePassword : copy.showPassword}
                    >
                      {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                    </button>
                  </div>
                  {password.message ? (
                    <span id="password-error" className="owner-field-error">
                      {password.message}
                      {form.password.length > 0 ? ` · ${form.password.length}/${PASSWORD_MIN}` : null}
                    </span>
                  ) : form.password.length > 0 ? (
                    <span id="password-hint" className={`password-strength-hint is-${strength}`} aria-live="polite">
                      <span className="password-strength-bars" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                      </span>
                      <span>
                        {strength === "short"
                          ? `${copy.passwordWeak} · ${form.password.length}/${PASSWORD_MIN}`
                          : strength === "ok"
                            ? copy.passwordOk
                            : copy.passwordGood}
                      </span>
                    </span>
                  ) : null}
                </div>
                <p className="owner-form-legal">
                  {legalParts.map((part, index) =>
                    part === "{terms}" ? (
                      <button key={index} type="button" className="owner-legal-link" onClick={() => setLegalDoc("terms")}>
                        {copy.legalTerms}
                      </button>
                    ) : part === "{privacy}" ? (
                      <button key={index} type="button" className="owner-legal-link" onClick={() => setLegalDoc("privacy")}>
                        {copy.legalPrivacy}
                      </button>
                    ) : (
                      <span key={index}>{part}</span>
                    ),
                  )}
                </p>
                {error && (
                  <div className="auth-error" role="alert">
                    <AlertIcon />
                    {error.kind === "taken" ? (
                      <span>
                        {copy.taken}{" "}
                        <Link href="/login" className="owner-error-link">
                          {copy.takenAction}
                        </Link>
                      </span>
                    ) : (
                      <span>{error.text}</span>
                    )}
                  </div>
                )}
                <Button type="submit" variant="primary" size="md" block loading={busy} rightIcon={<ArrowRightIcon />}>
                  {copy.submit}
                </Button>
              </form>
              <p className="auth-links">
                {copy.exists} <Link href="/login">{copy.login}</Link>
              </p>
            </>
          )}
        </section>
      </main>
      <SiteFooter />

      <ModalShell
        open={legal !== null}
        onClose={() => setLegalDoc(null)}
        size="lg"
        labelledBy="register-legal-title"
        className="legal-modal"
        surface="dark"
      >
        {legal ? (
          <>
            <ModalHeader
              kicker={legal.badge}
              title={legal.title}
              titleId="register-legal-title"
              subtitle={legal.updatedAt}
              onClose={() => setLegalDoc(null)}
            />
            <ModalBody className="legal-modal-body">
              {legal.sections.map((section) => (
                <article key={section.title} className="legal-modal-section">
                  <h4>{section.title}</h4>
                  {section.paragraphs.map((paragraph, index) => (
                    <p key={index}>{paragraph}</p>
                  ))}
                </article>
              ))}
            </ModalBody>
            <ModalFooter>
              <Button variant="secondary" size="md" onClick={() => setLegalDoc(null)}>
                {site.footer.modalClose}
              </Button>
            </ModalFooter>
          </>
        ) : null}
      </ModalShell>
    </div>
  );
}
