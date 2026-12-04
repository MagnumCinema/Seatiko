import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api";
import { apiErrorKey, appleErrorKey, socialApiErrorKey, telegramErrorKey } from "@/lib/api-error-message";
import { AppleAuthError, appleErrorCode, appleSdkUrl, readAppleResponse } from "@/lib/apple-signin";
import { appleConfig, telegramConfig } from "@/lib/auth-providers";
import { readTelegramUser, TelegramAuthError } from "@/lib/telegram-login";

const off = { google: { enabled: false, client_id: "" } };

describe("which providers the buttons use", () => {
  it("Apple needs enabled and a Services ID", () => {
    expect(appleConfig({ ...off, apple: { enabled: true, client_id: "md.seatiko.web" } })).toEqual({ clientId: "md.seatiko.web" });
    expect(appleConfig({ ...off, apple: { enabled: false, client_id: "" } })).toBeNull();
    expect(appleConfig({ ...off, apple: { enabled: true, client_id: "" } })).toBeNull();
    // An older API without the field: the button stays "soon".
    expect(appleConfig(off)).toBeNull();
  });

  it("Telegram needs enabled and the bot id", () => {
    expect(telegramConfig({ ...off, telegram: { enabled: true, bot_username: "SeatikoBot", bot_id: "123" } })).toEqual({ botId: "123", botUsername: "SeatikoBot" });
    expect(telegramConfig({ ...off, telegram: { enabled: false, bot_username: "", bot_id: "" } })).toBeNull();
    expect(telegramConfig(off)).toBeNull();
  });
});

describe("Sign in with Apple answer", () => {
  it("loads Apple's script in the page language", () => {
    expect(appleSdkUrl("ru")).toContain("/ru_RU/appleid.auth.js");
    expect(appleSdkUrl("ro")).toContain("/ro_RO/");
    expect(appleSdkUrl("xx")).toContain("/en_US/");
  });

  it("takes the identity token and, on the first sign-in, the name", () => {
    const response = { authorization: { id_token: "jwt", state: "s1" }, user: { name: { firstName: " Ada ", lastName: "Lovelace" }, email: "a@b.c" } };
    expect(readAppleResponse(response, "s1", "n1")).toEqual({ credential: "jwt", nonce: "n1", firstName: "Ada", lastName: "Lovelace" });
    expect(readAppleResponse({ authorization: { id_token: "jwt", state: "s1" } }, "s1", "n1")).toEqual({ credential: "jwt", nonce: "n1", firstName: "", lastName: "" });
  });

  it("refuses an answer for another sign-in (state) or without a token", () => {
    expect(() => readAppleResponse({ authorization: { id_token: "jwt", state: "other" } }, "s1", "n1")).toThrow(AppleAuthError);
    expect(() => readAppleResponse({ authorization: { state: "s1" } }, "s1", "n1")).toThrow(AppleAuthError);
    expect(() => readAppleResponse({}, "s1", "n1")).toThrow(AppleAuthError);
  });

  it("maps Apple's errors: a closed window is silent, a blocked one says so", () => {
    expect(appleErrorCode({ error: "popup_closed_by_user" })).toBe("popup_closed");
    expect(appleErrorCode({ error: "user_cancelled_authorize" })).toBe("popup_closed");
    expect(appleErrorCode({ error: "popup_blocked_by_browser" })).toBe("popup_blocked");
    expect(appleErrorCode(new Error("x"))).toBe("apple_failed");
    expect(appleErrorKey("popup_blocked")).toBe("error.apple_popup_blocked");
    expect(appleErrorKey("apple_failed")).toBe("error.apple_unavailable");
  });
});

describe("Telegram widget answer", () => {
  it("passes the signed fields on unchanged", () => {
    const user = { id: 42, first_name: "Ada", auth_date: 1764849600, hash: "ab".repeat(32) };
    expect(readTelegramUser(user)).toBe(user);
  });

  it("false (closed or declined) is a closed window; anything unsigned fails", () => {
    expect(() => readTelegramUser(false)).toThrow(new TelegramAuthError("popup_closed"));
    expect(() => readTelegramUser({ id: 1 })).toThrow(new TelegramAuthError("telegram_failed"));
    expect(telegramErrorKey()).toBe("error.telegram_unavailable");
  });
});

describe("API errors of Apple / Telegram sign-in", () => {
  it("never shows raw codes", () => {
    expect(apiErrorKey(new ApiError(401, "invalid_apple_token"))).toBe("error.apple_unavailable");
    expect(apiErrorKey(new ApiError(503, "apple_signin_disabled"))).toBe("error.apple_unavailable");
    expect(apiErrorKey(new ApiError(401, "invalid_telegram_auth"))).toBe("error.telegram_unavailable");
    expect(apiErrorKey(new ApiError(401, "telegram_auth_expired"))).toBe("error.telegram_expired");
    expect(apiErrorKey(new ApiError(503, "telegram_signin_disabled"))).toBe("error.telegram_unavailable");
    expect(apiErrorKey(new ApiError(400, "email_missing"))).toBe("error.email_missing");
  });

  it("an Apple email already taken asks for the password, without the Google advice", () => {
    expect(socialApiErrorKey("apple", new ApiError(409, "link_required"))).toBe("error.apple_link_required");
    expect(socialApiErrorKey("telegram", new ApiError(401, "telegram_auth_expired"))).toBe("error.telegram_expired");
  });
});
