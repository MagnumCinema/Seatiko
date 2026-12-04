"use client";

import { type ReactNode, useEffect, useState } from "react";
import { useLocale } from "@/components/locale-provider";
import { appleConfig, loadAuthProviders, telegramConfig } from "@/lib/auth-providers";
import { AppleAuthError, type AppleResult, preloadAppleSdk, signInWithApple } from "@/lib/apple-signin";
import { preloadTelegramSdk, signInWithTelegram, TelegramAuthError, type TelegramAuthData } from "@/lib/telegram-login";

// Sign in with Apple and Telegram from the site's own buttons. Each provider is on only when
// GET /auth/providers says so (APPLE_CLIENT_IDS; TELEGRAM_BOT_TOKEN + TELEGRAM_BOT_USERNAME);
// its script is loaded ahead of the click, because the provider's window must open straight
// from the click or the browser blocks it.

export type SocialProviders = {
  /** null: the server has Apple sign-in off (or did not answer). */
  apple: { clientId: string } | null;
  telegram: { botId: string; botUsername: string } | null;
  /** The server answered (or failed): until then nothing is known. */
  loaded: boolean;
};

/** Which of Apple / Telegram the server has on. */
export function useSocialProviders(): SocialProviders {
  const [state, setState] = useState<SocialProviders>({ apple: null, telegram: null, loaded: false });
  useEffect(() => {
    let alive = true;
    loadAuthProviders()
      .then((p) => {
        if (alive) setState({ apple: appleConfig(p), telegram: telegramConfig(p), loaded: true });
      })
      .catch(() => {
        if (alive) setState({ apple: null, telegram: null, loaded: true });
      });
    return () => {
      alive = false;
    };
  }, []);
  return state;
}

type ScriptState = "loading" | "ready" | "failed";

function useScript(load: (() => Promise<void>) | null): ScriptState {
  const [state, setState] = useState<ScriptState>("loading");
  useEffect(() => {
    if (!load) return;
    let alive = true;
    load().then(
      () => alive && setState("ready"),
      () => alive && setState("failed"),
    );
    return () => {
      alive = false;
    };
  }, [load]);
  return state;
}

type WrapProps = {
  className?: string;
  /** The site's own button; a click anywhere on it opens the provider's window. */
  children: ReactNode;
  /** popup_blocked or apple_failed / telegram_failed; a closed window is not reported. */
  onError?: (code: string) => void;
  /** Checked on click before the provider's window opens. */
  canStart?: () => boolean;
};

export function AppleSignInButton({ clientId, onResult, onError, canStart, className, children }: WrapProps & { clientId: string; onResult: (result: AppleResult) => void }) {
  const { locale } = useLocale();
  const [load] = useState(() => () => preloadAppleSdk(locale));
  const script = useScript(load);

  function start() {
    if (canStart && !canStart()) return;
    if (script === "failed") return onError?.("apple_failed");
    if (script !== "ready") return;
    // Synchronous from the click, so the browser lets Apple's window open.
    signInWithApple(clientId)
      .then(onResult)
      .catch((error: unknown) => {
        const code = error instanceof AppleAuthError ? error.code : "apple_failed";
        if (code !== "popup_closed") onError?.(code);
      });
  }

  return (
    <div className={`social-auth-wrap${className ? ` ${className}` : ""}`} data-state={script} onClick={start}>
      {children}
    </div>
  );
}

export function TelegramSignInButton({ botId, onResult, onError, canStart, className, children }: WrapProps & { botId: string; onResult: (data: TelegramAuthData) => void }) {
  const { locale } = useLocale();
  const script = useScript(preloadTelegramSdk);

  function start() {
    if (canStart && !canStart()) return;
    if (script === "failed") return onError?.("telegram_failed");
    if (script !== "ready") return;
    signInWithTelegram(botId, locale)
      .then(onResult)
      .catch((error: unknown) => {
        const code = error instanceof TelegramAuthError ? error.code : "telegram_failed";
        if (code !== "popup_closed") onError?.(code);
      });
  }

  return (
    <div className={`social-auth-wrap${className ? ` ${className}` : ""}`} data-state={script} onClick={start}>
      {children}
    </div>
  );
}

/** Apple logo for site-styled Apple buttons (follows the text colour). */
export function AppleLogo({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 6.37c.62-.75 1.04-1.8 0.93-2.85-.9.04-1.99.6-2.63 1.35-.57.65-1.06 1.71-.93 2.73 1 .08 2.01-.48 2.63-1.23z" />
    </svg>
  );
}

/** Telegram logo for site-styled Telegram buttons (follows the text colour). */
export function TelegramLogo({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm4.64 6.8c-.15 1.58-.8 5.42-1.13 7.19-.14.75-.42 1-.68 1.03-.58.05-1.02-.38-1.58-.75-.88-.58-1.38-.94-2.23-1.5-.99-.65-.35-1.01.22-1.59.15-.15 2.71-2.48 2.76-2.69a.2.2 0 00-.05-.18c-.06-.05-.14-.03-.21-.02-.09.02-1.49.95-4.22 2.79-.4.27-.76.41-1.08.4-.36-.01-1.04-.2-1.55-.37-.63-.2-1.12-.31-1.08-.66.02-.18.27-.36.74-.55 2.92-1.27 4.86-2.11 5.83-2.52 2.77-1.18 3.35-1.39 3.73-1.39.08 0 .27.02.39.12.1.08.13.19.14.27-.01.06.01.24 0 .38z" />
    </svg>
  );
}
