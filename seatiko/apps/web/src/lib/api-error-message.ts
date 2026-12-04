import type { MessageKey } from "@/components/locale-provider";
import { ApiError } from "@/lib/api";

const CODE_KEYS: Record<string, MessageKey> = {
  email_taken: "error.email_taken",
  invalid_credentials: "error.invalid_credentials",
  user_not_found: "error.invalid_credentials",
  invalid_body: "error.invalid_input",
  active_reservation_exists: "error.active_reservation",
  table_not_free: "error.table_not_free",
  notes_too_long: "error.notes_too_long",
  invalid_time: "error.invalid_time",
  venue_not_bookable: "error.venue_not_bookable",
  party_too_large: "error.party_too_large",
  party_too_small: "error.party_too_small",
  frequent_no_shows: "error.frequent_no_shows",
  not_enough_seats: "error.not_enough_seats",
  table_reserved: "error.table_reserved",
  slot_taken: "error.slot_taken",
  undo_expired: "error.undo_expired",
  invalid_phone: "error.invalid_phone",
  name_too_long: "error.name_too_long",
  awaiting_confirmation: "error.awaiting_confirmation",
  invalid_guests: "error.invalid_guests",
  invalid_duration: "error.invalid_duration",
  forbidden: "error.forbidden",
  invalid_status: "error.invalid_status",
  reservation_not_found: "error.not_found",
  not_found: "error.not_found",
  link_required: "error.google_link_required",
  google_email_unverified: "error.google_email_unverified",
  invalid_google_token: "error.google_unavailable",
  google_unavailable: "error.google_unavailable",
  google_signin_disabled: "error.google_unavailable",
  google_linked_elsewhere: "error.google_linked_elsewhere",
  google_already_connected: "error.google_already_connected",
  invalid_apple_token: "error.apple_unavailable",
  apple_unavailable: "error.apple_unavailable",
  apple_signin_disabled: "error.apple_unavailable",
  invalid_telegram_auth: "error.telegram_unavailable",
  telegram_signin_disabled: "error.telegram_unavailable",
  telegram_auth_expired: "error.telegram_expired",
  email_missing: "error.email_missing",
  wrong_password: "error.wrong_password",
  password_required: "error.password_required",
  password_required_first: "error.password_required_first",
  too_many_attempts: "error.too_many_attempts",
  rate_limited: "error.too_many_attempts",
  account_blocked: "error.account_blocked",
  name_required: "error.name_required",
  password_too_long: "error.password_too_long",
  token_invalid: "error.token_invalid",
  token_used: "error.token_used",
  token_expired: "error.token_expired",
  email_not_verified: "error.email_not_verified",
  last_admin: "error.last_admin",
  cannot_change_self: "error.cannot_change_self",
};

/** Parameters of the message: {minutes} to wait after 429 (Retry-After, at least 1). */
export function apiErrorParams(error: unknown): Record<string, number> {
  const seconds = error instanceof ApiError ? error.retryAfter ?? 60 : 60;
  return { minutes: Math.max(1, Math.ceil(seconds / 60)) };
}

/** Message key for a failure of Google's window (lib/google-oauth), not of the API. */
export function googleErrorKey(code: string): MessageKey {
  if (code === "popup_blocked") return "error.google_popup_blocked";
  if (code === "access_denied") return "error.google_access_denied";
  return "error.google_unavailable";
}

/** Message key for a failure of Apple's window (lib/apple-signin), not of the API. */
export function appleErrorKey(code: string): MessageKey {
  return code === "popup_blocked" ? "error.apple_popup_blocked" : "error.apple_unavailable";
}

/** Message key for a failure of Telegram's window (lib/telegram-login), not of the API. */
export function telegramErrorKey(): MessageKey {
  return "error.telegram_unavailable";
}

/**
 * Message key for a failed Apple / Telegram sign-in at the API: an existing account with the
 * Apple email is told to sign in with its password (no "connect Google" advice).
 */
export function socialApiErrorKey(provider: "apple" | "telegram", error: unknown): MessageKey {
  if (provider === "apple" && error instanceof ApiError && error.code === "link_required") return "error.apple_link_required";
  return apiErrorKey(error);
}

/** Message key for an API failure; never shows raw server codes to guests. */
export function apiErrorKey(error: unknown): MessageKey {
  if (error instanceof ApiError) {
    const known = CODE_KEYS[error.code];
    if (known) return known;
    return error.status === 401 ? "table.login_needed" : "common.error";
  }
  if (error instanceof TypeError) return "error.network";
  // fetch aborted by a timeout signal (no answer from the server in time).
  if (error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError")) return "error.network";
  return "common.error";
}
