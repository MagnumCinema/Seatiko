"use client";

import { useState, type FormEvent } from "react";
import { appleSignIn, googleSignIn, login, register, telegramSignIn } from "@/lib/api";
import { GoogleLogo, GoogleSignInButton } from "@/components/google-sign-in-button";
import { AppleLogo, AppleSignInButton, TelegramLogo, TelegramSignInButton, useSocialProviders } from "@/components/social-sign-in";
import { apiErrorKey, appleErrorKey, googleErrorKey, socialApiErrorKey, telegramErrorKey } from "@/lib/api-error-message";
import type { AppleResult } from "@/lib/apple-signin";
import type { TelegramAuthData } from "@/lib/telegram-login";
import { useLocale, type MessageKey } from "@/components/locale-provider";
import { Button } from "@/components/ui/button";

type AuthFormProps = {
  /** Called after the token is stored (header updates via the auth-change event). */
  onSuccess: () => void;
  onCancel?: () => void;
  hint?: string;
  titleId?: string;
  initialMode?: "login" | "register";
};

export function AuthForm({
  onSuccess,
  onCancel,
  hint,
  titleId,
  initialMode = "login",
}: AuthFormProps) {
  const { locale, t } = useLocale();
  const [mode, setMode] = useState<"login" | "register">(initialMode);
  const [form, setForm] = useState({ email: "", password: "", first_name: "", last_name: "" });
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<MessageKey | null>(null);
  // No Google button when the server has Google sign-in off.
  const [googleOff, setGoogleOff] = useState(false);
  // Apple / Telegram buttons only when the server has them on.
  const social = useSocialProviders();

  const update = (field: keyof typeof form) => (value: string) =>
    setForm((prev) => ({ ...prev, [field]: value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setErrorKey(null);
    try {
      if (mode === "register") {
        await register({
          email: form.email.trim(),
          password: form.password,
          first_name: form.first_name.trim(),
          last_name: form.last_name.trim(),
          locale,
        });
      } else {
        await login({ email: form.email.trim(), password: form.password });
      }
      onSuccess();
    } catch (error) {
      setErrorKey(apiErrorKey(error));
    } finally {
      setBusy(false);
    }
  }

  /** Google's ID token → session; a first sign-in creates a guest account. */
  async function google(credential: string, nonce: string) {
    setBusy(true);
    setErrorKey(null);
    try {
      await googleSignIn({ credential, nonce, locale, role: "guest" });
      onSuccess();
    } catch (error) {
      setErrorKey(apiErrorKey(error));
    } finally {
      setBusy(false);
    }
  }

  /** Apple's identity token → session; the name comes only on the first sign-in. */
  async function apple(result: AppleResult) {
    setBusy(true);
    setErrorKey(null);
    try {
      await appleSignIn({ credential: result.credential, nonce: result.nonce, first_name: result.firstName, last_name: result.lastName, locale, role: "guest" });
      onSuccess();
    } catch (error) {
      setErrorKey(socialApiErrorKey("apple", error));
    } finally {
      setBusy(false);
    }
  }

  /** Telegram's signed fields → session. */
  async function telegram(authData: TelegramAuthData) {
    setBusy(true);
    setErrorKey(null);
    try {
      await telegramSignIn({ auth_data: authData, locale, role: "guest" });
      onSuccess();
    } catch (error) {
      setErrorKey(socialApiErrorKey("telegram", error));
    } finally {
      setBusy(false);
    }
  }

  const title = mode === "login" ? t("auth.login") : t("auth.register");

  return (
    <form className="booking-popup-auth" onSubmit={(e) => void submit(e)} noValidate>
      <h3 id={titleId}>{title}</h3>
      <p className="web-book-muted">{hint ?? t("res.auth_save")}</p>
      {(!googleOff || social.apple || social.telegram) && (
        <div className="auth-social-stack">
          {!googleOff && (
            <GoogleSignInButton
              redirect={{ role: "guest" }}
              onCredential={(credential, nonce) => void google(credential, nonce)}
              onUnavailable={() => setGoogleOff(true)}
              onError={(code) => setErrorKey(googleErrorKey(code))}
            >
              <button type="button" className="btn btn--secondary btn--md btn--block auth-social-btn google auth-social-btn-wide">
                <GoogleLogo />
                <span>{t("google.continue")}</span>
              </button>
            </GoogleSignInButton>
          )}
          {social.apple && (
            <AppleSignInButton clientId={social.apple.clientId} onResult={(r) => void apple(r)} onError={(code) => setErrorKey(appleErrorKey(code))}>
              <button type="button" className="btn btn--secondary btn--md btn--block auth-social-btn apple auth-social-btn-wide">
                <AppleLogo />
                <span>{t("apple.continue")}</span>
              </button>
            </AppleSignInButton>
          )}
          {social.telegram && (
            <TelegramSignInButton botId={social.telegram.botId} onResult={(d) => void telegram(d)} onError={() => setErrorKey(telegramErrorKey())}>
              <button type="button" className="btn btn--secondary btn--md btn--block auth-social-btn telegram auth-social-btn-wide">
                <TelegramLogo />
                <span>{t("telegram.continue")}</span>
              </button>
            </TelegramSignInButton>
          )}
        </div>
      )}
      {mode === "register" && (
        <>
          <input
            aria-label={t("auth.first_name")}
            placeholder={t("auth.first_name")}
            autoComplete="given-name"
            value={form.first_name}
            onChange={(e) => update("first_name")(e.target.value)}
          />
          <input
            aria-label={t("auth.last_name")}
            placeholder={t("auth.last_name")}
            autoComplete="family-name"
            value={form.last_name}
            onChange={(e) => update("last_name")(e.target.value)}
          />
        </>
      )}
      <input
        data-autofocus
        type="email"
        aria-label={t("auth.email")}
        placeholder={t("auth.email")}
        autoComplete="email"
        required
        value={form.email}
        onChange={(e) => update("email")(e.target.value)}
      />
      <input
        type="password"
        aria-label={t("auth.password")}
        placeholder={t("auth.password")}
        autoComplete={mode === "login" ? "current-password" : "new-password"}
        required
        value={form.password}
        onChange={(e) => update("password")(e.target.value)}
      />
      {errorKey && (
        <p className="web-book-error" role="alert">
          {t(errorKey)}
        </p>
      )}
      <Button type="submit" size="md" block loading={busy}>
        {title}
      </Button>
      <button
        type="button"
        className="btn btn--link"
        onClick={() => {
          setErrorKey(null);
          setMode((m) => (m === "login" ? "register" : "login"));
        }}
      >
        {mode === "login" ? t("auth.switch_register") : t("auth.switch_login")}
      </button>
      {onCancel && (
        <button type="button" className="btn btn--ghost btn--md btn--block" onClick={onCancel}>
          {t("common.cancel")}
        </button>
      )}
    </form>
  );
}
