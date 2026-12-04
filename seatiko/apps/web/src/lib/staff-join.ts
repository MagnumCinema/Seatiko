import { ApiError, type StaffInvite } from "@/lib/api";

/**
 * The /staff/join page (BACKEND_TASKS №15): an invitation link from the email, the list of one's
 * invitations (from the app notice) and the shift QR. Pure functions, no React.
 */

/** Why a link can no longer be answered. */
export type DeadLink = "not_found" | "expired" | "used" | "declined";

export function deadLinkOf(error: unknown): DeadLink | null {
  if (!(error instanceof ApiError)) return null;
  switch (error.code) {
    case "invite_not_found":
    case "invalid_invite":
      return "not_found";
    case "invite_expired":
      return "expired";
    case "invite_used":
      return "used";
    case "invite_declined":
      return "declined";
    default:
      return null;
  }
}

/** What a scan of the shift QR can run into. */
export type QrProblem = "invalid" | "expired" | "member" | "inactive";

export function qrProblemOf(error: unknown): QrProblem | null {
  if (!(error instanceof ApiError)) return null;
  switch (error.code) {
    case "invalid_qr":
      return "invalid";
    case "qr_expired":
      return "expired";
    case "already_member":
      return "member";
    case "staff_inactive":
      return "inactive";
    default:
      return null;
  }
}

/** How the page asks for an answer, once the invitation and the session are known. */
export type JoinScreen =
  /** Signed out, the address has an account: sign in first. */
  | { kind: "signin" }
  /** Signed out, no account yet: signing up from the link is the yes. */
  | { kind: "signup" }
  /** Signed in with the invited address: «Принять» / «Отклонить». */
  | { kind: "confirm" }
  /** Signed in with another address. */
  | { kind: "mismatch"; me: string };

export const sameEmail = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function joinScreen(invite: Pick<StaffInvite, "email" | "account_exists">, me: { email: string } | null): JoinScreen {
  if (!me) return invite.account_exists ? { kind: "signin" } : { kind: "signup" };
  return sameEmail(me.email, invite.email) ? { kind: "confirm" } : { kind: "mismatch", me: me.email };
}

/** The role as the person reads it: the owner's name, else the preset's, else the key. */
export function inviteRoleName(invite: Pick<StaffInvite, "role" | "role_name">, presets: Record<string, string>): string {
  return invite.role_name?.trim() || presets[invite.role] || invite.role;
}

// The link's secret leaves the address bar on arrival and waits in this tab while the person signs in.
const STORE_KEY = "seatiko.staffInvite";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const tabStore = (): Store | null => {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
};

/** Keeps the token for the way back from sign-in; false when the tab cannot keep it. */
export function rememberInvite(token: string, store: Store | null = tabStore()): boolean {
  try {
    store?.setItem(STORE_KEY, token);
    return store?.getItem(STORE_KEY) === token;
  } catch {
    return false;
  }
}

export function recallInvite(store: Store | null = tabStore()): string {
  try {
    return store?.getItem(STORE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function forgetInvite(store: Store | null = tabStore()): void {
  try {
    store?.removeItem(STORE_KEY);
  } catch {
    /* nothing kept */
  }
}

/** Where sign-in returns to: the join page, with the token in the address only when the tab could not keep it. */
export function joinReturnPath(token: string, kept: boolean): string {
  return kept || !token ? "/staff/join" : `/staff/join?invite=${encodeURIComponent(token)}`;
}

export function signInPath(next: string): string {
  return `/login?next=${encodeURIComponent(next)}`;
}
