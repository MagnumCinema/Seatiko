// Telegram Login Widget with the site's own button: Telegram's script opens its login window
// (oauth.telegram.org) for our bot and hands back the person's signed fields (id, names,
// username, photo_url, auth_date, hash). The API checks the hash against the bot token and
// that auth_date is under a day old. Telegram shares no email.
//
// The bot needs the site's domain set in @BotFather (/setdomain).

import { loadScript } from "@/lib/script-loader";

export const TELEGRAM_SCRIPT = "https://telegram.org/js/telegram-widget.js?22";

/** The fields exactly as Telegram signed them; sent to the API unchanged. */
export type TelegramAuthData = Record<string, string | number>;

export class TelegramAuthError extends Error {
  constructor(readonly code: "popup_closed" | "telegram_failed") {
    super(code);
  }
}

type TelegramLoginSdk = {
  auth(options: { bot_id: string; request_access?: string; lang?: string }, callback: (user: TelegramAuthData | false) => void): void;
};

declare global {
  interface Window {
    Telegram?: { Login?: TelegramLoginSdk };
  }
}

/** Loads Telegram's script ahead of the click: auth must open its window synchronously. */
export function preloadTelegramSdk(): Promise<void> {
  return loadScript(TELEGRAM_SCRIPT);
}

/** Telegram's answer: the signed fields, or false when the person closed the window or said no. */
export function readTelegramUser(user: TelegramAuthData | false | null | undefined): TelegramAuthData {
  if (!user) throw new TelegramAuthError("popup_closed");
  if (typeof user !== "object" || !("hash" in user) || !("id" in user)) throw new TelegramAuthError("telegram_failed");
  return user;
}

/** Opens Telegram's login window for our bot. Call it straight from a click after the preload. */
export function signInWithTelegram(botId: string, locale: string): Promise<TelegramAuthData> {
  const sdk = window.Telegram?.Login;
  if (!sdk) return Promise.reject(new TelegramAuthError("telegram_failed"));
  return new Promise((resolve, reject) => {
    try {
      sdk.auth({ bot_id: botId, lang: locale }, (user) => {
        try {
          resolve(readTelegramUser(user));
        } catch (error) {
          reject(error);
        }
      });
    } catch {
      reject(new TelegramAuthError("telegram_failed"));
    }
  });
}
