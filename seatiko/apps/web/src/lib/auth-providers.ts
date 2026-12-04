import { fetchAuthProviders, type AuthProviders } from "@/lib/api";

// GET /auth/providers once per page load for every sign-in button (Google, Apple,
// Telegram); a failed request is forgotten so the next button asks again.

let providersPromise: Promise<AuthProviders> | null = null;

export function loadAuthProviders(): Promise<AuthProviders> {
  providersPromise ??= fetchAuthProviders().catch((error) => {
    providersPromise = null;
    throw error;
  });
  return providersPromise;
}

/** Whether the server has the provider on, with what its button needs. */
export function appleConfig(p: AuthProviders): { clientId: string } | null {
  return p.apple?.enabled && p.apple.client_id ? { clientId: p.apple.client_id } : null;
}

export function telegramConfig(p: AuthProviders): { botId: string; botUsername: string } | null {
  return p.telegram?.enabled && p.telegram.bot_id ? { botId: p.telegram.bot_id, botUsername: p.telegram.bot_username } : null;
}
