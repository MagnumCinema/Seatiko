// Sign in with Apple through Apple's own JS (popup mode): our button calls AppleID.auth.signIn,
// Apple's window asks the person, and the promise resolves with an identity token (a JWT) and,
// on the first sign-in only, the person's name. The API verifies the token (iss, aud = our
// Services ID, exp) and the nonce made here; no client secret is involved.
//
// The Services ID needs the site's domain and "<site origin>/login" as a return URL.

import { loadScript } from "@/lib/script-loader";

export type AppleResult = { credential: string; nonce: string; firstName: string; lastName: string };

export class AppleAuthError extends Error {
  constructor(readonly code: "popup_closed" | "popup_blocked" | "apple_failed") {
    super(code);
  }
}

type AppleSignInResponse = {
  authorization?: { id_token?: string; code?: string; state?: string };
  user?: { name?: { firstName?: string; lastName?: string }; email?: string };
};

type AppleIdSdk = {
  auth: {
    init(config: { clientId: string; scope: string; redirectURI: string; state: string; nonce: string; usePopup: boolean }): void;
    signIn(): Promise<AppleSignInResponse>;
  };
};

declare global {
  interface Window {
    AppleID?: AppleIdSdk;
  }
}

const SDK_LOCALES: Record<string, string> = { ru: "ru_RU", en: "en_US", ro: "ro_RO" };

/** Apple's script for the page language (the window it opens follows it). */
export function appleSdkUrl(locale: string): string {
  return `https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/${SDK_LOCALES[locale] ?? "en_US"}/appleid.auth.js`;
}

/** Loads Apple's script ahead of the click: signIn must open its window synchronously. */
export function preloadAppleSdk(locale: string): Promise<void> {
  return loadScript(appleSdkUrl(locale));
}

function random(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Apple's error strings → ours: a closed or cancelled window is not an error to show. */
export function appleErrorCode(error: unknown): AppleAuthError["code"] {
  const raw = typeof error === "object" && error && "error" in error ? String((error as { error: unknown }).error) : "";
  if (raw === "popup_closed_by_user" || raw === "user_cancelled_authorize") return "popup_closed";
  if (raw === "popup_blocked_by_browser") return "popup_blocked";
  return "apple_failed";
}

/** Reads Apple's answer; the state must be the one this sign-in sent. */
export function readAppleResponse(response: AppleSignInResponse, state: string, nonce: string): AppleResult {
  const token = response.authorization?.id_token;
  if (!token || response.authorization?.state !== state) throw new AppleAuthError("apple_failed");
  const name = response.user?.name;
  return { credential: token, nonce, firstName: (name?.firstName ?? "").trim(), lastName: (name?.lastName ?? "").trim() };
}

/**
 * Opens Apple's sign-in window and resolves with the identity token, its nonce and (first
 * sign-in only) the name. Call it straight from a click after preloadAppleSdk resolved.
 */
export function signInWithApple(clientId: string): Promise<AppleResult> {
  const sdk = window.AppleID;
  if (!sdk) return Promise.reject(new AppleAuthError("apple_failed"));
  const state = random();
  const nonce = random();
  try {
    sdk.auth.init({ clientId, scope: "name email", redirectURI: `${window.location.origin}/login`, state, nonce, usePopup: true });
    return sdk.auth.signIn().then(
      (response) => readAppleResponse(response, state, nonce),
      (error: unknown) => {
        throw error instanceof AppleAuthError ? error : new AppleAuthError(appleErrorCode(error));
      },
    );
  } catch {
    return Promise.reject(new AppleAuthError("apple_failed"));
  }
}
