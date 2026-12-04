import type { AppNotification } from "@/lib/api";
import type { MessageKey } from "@/components/locale-provider";

/** Message key per notification kind (messages/*.json, `notify.*`). */
export const NOTIFICATION_TEXT: Record<string, MessageKey> = {
  PREORDER_CREATED: "notify.preorder_created",
  PREORDER_UPDATED: "notify.preorder_updated",
  PREORDER_CANCELLED: "notify.preorder_cancelled",
  PREORDER_PREPARING: "notify.preorder_preparing",
  PREORDER_ADULT_REMOVED: "notify.preorder_adult_removed",
  PREORDER_AGE_REFUSED: "notify.preorder_age_refused",
  ADULT_GRANTED: "notify.adult_granted",
  ADULT_REVOKED: "notify.adult_revoked",
  RESERVATION_CANCELLED: "notify.reservation_cancelled",
  RESERVATION_NO_SHOW: "notify.reservation_no_show",
  RESERVATION_PENDING: "notify.reservation_pending",
  RESERVATION_CONFIRMED: "notify.reservation_confirmed",
  RESERVATION_DECLINED: "notify.reservation_declined",
  WAITLIST_READY: "notify.waitlist_ready",
  WAITLIST_EXPIRED: "notify.waitlist_expired",
  TABLE_RELEASE_DUE: "notify.table_release_due",
  TABLE_RELEASE_EXTENDED: "notify.table_release_extended",
  OWNERSHIP_TRANSFER_OFFERED: "notify.ownership_offered",
  OWNERSHIP_TRANSFER_CANCELLED: "notify.ownership_cancelled",
  OWNERSHIP_TRANSFER_ACCEPTED: "notify.ownership_accepted",
  OWNERSHIP_TRANSFER_DECLINED: "notify.ownership_declined",
  APPLICATION_APPROVED: "notify.application_approved",
  APPLICATION_REJECTED: "notify.application_rejected",
  APPLICATION_PUBLISHED: "notify.application_published",
  CHANGE_REQUEST_APPROVED: "notify.change_request_approved",
  CHANGE_REQUEST_REJECTED: "notify.change_request_rejected",
  VENUE_SUSPENDED: "notify.venue_suspended",
  VENUE_RESTORED: "notify.venue_restored",
  BOOKING_PAUSED_BY_ADMIN: "notify.booking_paused_by_admin",
  BOOKING_RESUMED_BY_ADMIN: "notify.booking_resumed_by_admin",
  STAFF_INVITED: "notify.staff_invited",
  STAFF_INVITE_ACCEPTED: "notify.staff_invite_accepted",
  STAFF_INVITE_DECLINED: "notify.staff_invite_declined",
  STAFF_JOIN_REQUESTED: "notify.staff_join_requested",
  STAFF_JOIN_APPROVED: "notify.staff_join_approved",
};

/** To the owner: moderation and admin actions on their venue (BACKEND_TASKS №76, №78, №82). */
const MODERATION_KINDS = new Set([
  "APPLICATION_APPROVED",
  "APPLICATION_REJECTED",
  "APPLICATION_PUBLISHED",
  "CHANGE_REQUEST_APPROVED",
  "CHANGE_REQUEST_REJECTED",
  "VENUE_SUSPENDED",
  "VENUE_RESTORED",
  "BOOKING_PAUSED_BY_ADMIN",
  "BOOKING_RESUMED_BY_ADMIN",
]);

/** To the previous owner: what became of their offer (their cabinet, or the staff panel as a co-owner). */
const OWNER_ANSWERS = new Set(["OWNERSHIP_TRANSFER_ACCEPTED", "OWNERSHIP_TRANSFER_DECLINED"]);

const STAFF_KINDS = new Set(["PREORDER_CREATED", "PREORDER_UPDATED", "PREORDER_CANCELLED", "RESERVATION_PENDING", "TABLE_RELEASE_DUE"]);

/** To those who manage the team (BACKEND_TASKS №15): answers to invitations and requests to join. */
const TEAM_KINDS = new Set(["STAFF_INVITE_ACCEPTED", "STAFF_INVITE_DECLINED", "STAFF_JOIN_REQUESTED"]);

export function notificationTextKey(n: Pick<AppNotification, "kind">): MessageKey {
  return NOTIFICATION_TEXT[n.kind] ?? "notify.generic";
}

/** Where a click on the notification leads: staff panel / owner cabinet for venue events, else the guest account. */
export function notificationHref(n: Pick<AppNotification, "kind">, role?: string | null): string {
  // Offers of a venue are answered in the account, whatever the role (BACKEND_TASKS №21).
  if (n.kind === "OWNERSHIP_TRANSFER_OFFERED" || n.kind === "OWNERSHIP_TRANSFER_CANCELLED") return "/account#ownership";
  // An invitation to a team is answered on the join page, whatever the role (BACKEND_TASKS №15).
  if (n.kind === "STAFF_INVITED") return "/staff/join";
  if (n.kind === "STAFF_JOIN_APPROVED") return "/staff";
  if (TEAM_KINDS.has(n.kind) && role === "restaurant") return "/cabinet";
  if (role === "restaurant" && OWNER_ANSWERS.has(n.kind)) return "/cabinet";
  if (MODERATION_KINDS.has(n.kind) && role !== "admin") return "/cabinet";
  if (role === "staff") return "/staff";
  if (role === "restaurant" && (STAFF_KINDS.has(n.kind) || n.kind === "PREORDER_PREPARING")) return "/cabinet";
  if (role === "admin") return "/admin";
  return "/account";
}

/** Adds a live notification on top, without duplicates, keeping at most `max`. */
export function mergeNotification(list: AppNotification[], n: AppNotification, max = 30): AppNotification[] {
  return [n, ...list.filter((item) => item.id !== n.id)].slice(0, max);
}
