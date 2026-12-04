/**
 * Owner cabinet → «История действий»: turns the venue journal (GET /restaurant/activity — bookings,
 * floor, menu, team, roles, shifts, booking rules, and the application journal of profile, photos and
 * moderation) and the owner's profile change requests (GET /restaurant/change-requests) into a
 * readable, filterable feed. Pure functions only; the panel lives in components/cabinet-history.tsx.
 */
import type { ApplicationUpdate, ProfileChangeRequest, VenueActivity, VenueActivityChange } from "@/lib/api";
import { addDays, dayKey, normalizeSearch, VENUE_TIME_ZONE } from "@/lib/cabinet-bookings";

/** Actions the API writes today (venue-activity call sites, applications.service.ts, crm.repository.ts). */
export const KNOWN_ACTIONS = [
  "APPLICATION_CREATED",
  "PROFILE_UPDATED",
  "PHOTO_ADDED",
  "PHOTO_REMOVED",
  "APPLICATION_SUBMITTED",
  "APPLICATION_WITHDRAWN",
  "REVIEW_STARTED",
  "APPLICATION_APPROVED",
  "APPLICATION_REJECTED",
  "APPLICATION_PUBLISHED",
  "VENUE_SUSPENDED",
  "VENUE_RESTORED",
  "PROFILE_CHANGE_REQUESTED",
  "PROFILE_CHANGE_APPROVED",
  "PROFILE_CHANGE_REJECTED",
  "PROFILE_CHANGE_WITHDRAWN",
  "CRM_PROFILE_UPDATED",
  "RESERVATION_CREATED",
  "RESERVATION_REQUESTED",
  "RESERVATION_UPDATED",
  "RESERVATION_ARRIVAL_CONFIRMED",
  "RESERVATION_CONFIRMED",
  "RESERVATION_DECLINED",
  "RESERVATION_CANCELLED",
  "RESERVATION_RESTORED",
  "RESERVATION_SEATED",
  "RESERVATION_NO_SHOW",
  "TABLE_STATUS_CHANGED",
  "FLOOR_UPDATED",
  "QR_REISSUED",
  "MENU_ITEM_CREATED",
  "MENU_ITEM_UPDATED",
  "MENU_ITEM_DELETED",
  "MENU_ITEM_STOPPED",
  "MENU_ITEM_RESUMED",
  "STAFF_INVITED",
  "STAFF_JOINED",
  "STAFF_REMOVED",
  "STAFF_ROLE_CHANGED",
  "ROLE_CREATED",
  "ROLE_UPDATED",
  "ROLE_DELETED",
  "ROLES_PRESET_ADDED",
  "SHIFT_CREATED",
  "SHIFTS_CREATED",
  "SHIFTS_COPIED",
  "SHIFT_DELETED",
  "SHIFT_REASSIGNED",
  "SHIFT_RESPONDED",
  "RULES_UPDATED",
  "OWNERSHIP_TRANSFER_OFFERED",
  "OWNERSHIP_TRANSFER_CANCELLED",
  "OWNERSHIP_TRANSFER_DECLINED",
  "OWNERSHIP_TRANSFERRED",
] as const;
export type KnownAction = (typeof KNOWN_ACTIONS)[number];

export type HistoryCategory =
  | "bookings"
  | "floor"
  | "menu"
  | "team"
  | "rules"
  | "profile"
  | "photos"
  | "moderation"
  | "changes"
  | "other";
export type HistoryTone = "ok" | "info" | "warn" | "danger" | "muted";
/** Where an entry's link leads: a cabinet section or the public venue page. */
export type HistoryTarget =
  | "profile"
  | "overview"
  | "venue"
  | "reservations"
  | "floor"
  | "menu"
  | "staff"
  | "shifts"
  | "rules"
  | null;
export type HistoryActor = "owner" | "staff" | "guest" | "seatiko" | "system";

type ActionMeta = { category: HistoryCategory; tone: HistoryTone; target: HistoryTarget };

const m = (category: HistoryCategory, tone: HistoryTone, target: HistoryTarget): ActionMeta => ({ category, tone, target });

const ACTION_META: Record<KnownAction, ActionMeta> = {
  APPLICATION_CREATED: m("profile", "muted", "profile"),
  PROFILE_UPDATED: m("profile", "info", "profile"),
  PHOTO_ADDED: m("photos", "info", "profile"),
  PHOTO_REMOVED: m("photos", "warn", "profile"),
  APPLICATION_SUBMITTED: m("moderation", "info", "overview"),
  APPLICATION_WITHDRAWN: m("moderation", "muted", "profile"),
  REVIEW_STARTED: m("moderation", "muted", "overview"),
  APPLICATION_APPROVED: m("moderation", "ok", "overview"),
  APPLICATION_REJECTED: m("moderation", "danger", "profile"),
  APPLICATION_PUBLISHED: m("moderation", "ok", "venue"),
  VENUE_SUSPENDED: m("moderation", "danger", "overview"),
  VENUE_RESTORED: m("moderation", "ok", "venue"),
  PROFILE_CHANGE_REQUESTED: m("changes", "info", "profile"),
  PROFILE_CHANGE_APPROVED: m("changes", "ok", "profile"),
  PROFILE_CHANGE_REJECTED: m("changes", "danger", "profile"),
  PROFILE_CHANGE_WITHDRAWN: m("changes", "muted", "profile"),
  CRM_PROFILE_UPDATED: m("profile", "info", "profile"),
  RESERVATION_CREATED: m("bookings", "info", "reservations"),
  RESERVATION_REQUESTED: m("bookings", "info", "reservations"),
  RESERVATION_UPDATED: m("bookings", "info", "reservations"),
  RESERVATION_ARRIVAL_CONFIRMED: m("bookings", "ok", "reservations"),
  RESERVATION_CONFIRMED: m("bookings", "ok", "reservations"),
  RESERVATION_DECLINED: m("bookings", "danger", "reservations"),
  RESERVATION_CANCELLED: m("bookings", "warn", "reservations"),
  RESERVATION_RESTORED: m("bookings", "info", "reservations"),
  RESERVATION_SEATED: m("bookings", "ok", "reservations"),
  RESERVATION_NO_SHOW: m("bookings", "danger", "reservations"),
  TABLE_STATUS_CHANGED: m("floor", "muted", "floor"),
  FLOOR_UPDATED: m("floor", "info", "floor"),
  QR_REISSUED: m("floor", "warn", "floor"),
  MENU_ITEM_CREATED: m("menu", "info", "menu"),
  MENU_ITEM_UPDATED: m("menu", "info", "menu"),
  MENU_ITEM_DELETED: m("menu", "warn", "menu"),
  MENU_ITEM_STOPPED: m("menu", "warn", "menu"),
  MENU_ITEM_RESUMED: m("menu", "ok", "menu"),
  STAFF_INVITED: m("team", "info", "staff"),
  STAFF_JOINED: m("team", "ok", "staff"),
  STAFF_REMOVED: m("team", "warn", "staff"),
  STAFF_ROLE_CHANGED: m("team", "info", "staff"),
  ROLE_CREATED: m("team", "info", "staff"),
  ROLE_UPDATED: m("team", "info", "staff"),
  ROLE_DELETED: m("team", "warn", "staff"),
  ROLES_PRESET_ADDED: m("team", "info", "staff"),
  SHIFT_CREATED: m("team", "muted", "shifts"),
  SHIFTS_CREATED: m("team", "muted", "shifts"),
  SHIFTS_COPIED: m("team", "muted", "shifts"),
  SHIFT_DELETED: m("team", "warn", "shifts"),
  SHIFT_REASSIGNED: m("team", "info", "shifts"),
  SHIFT_RESPONDED: m("team", "info", "shifts"),
  RULES_UPDATED: m("rules", "info", "rules"),
  // Handing the venue over (BACKEND_TASKS №21): its block sits in the profile tab.
  OWNERSHIP_TRANSFER_OFFERED: m("team", "info", "profile"),
  OWNERSHIP_TRANSFER_CANCELLED: m("team", "muted", "profile"),
  OWNERSHIP_TRANSFER_DECLINED: m("team", "warn", "profile"),
  OWNERSHIP_TRANSFERRED: m("team", "ok", "profile"),
};

const OTHER_META: ActionMeta = { category: "other", tone: "muted", target: null };

export const isKnownAction = (action: string): action is KnownAction =>
  (KNOWN_ACTIONS as readonly string[]).includes(action);

export const actionMeta = (action: string): ActionMeta => (isKnownAction(action) ? ACTION_META[action] : OTHER_META);

/**
 * One field name for the same thing: the journal writes `hours`, `city`, `latitude`,
 * a change request patch carries `hours_text`, `city_id`, `lat`. Map point halves
 * collapse into one `location`.
 */
export type HistoryField =
  | "name"
  | "description"
  | "address"
  | "cuisine"
  | "venue_type"
  | "phone"
  | "email"
  | "website"
  | "event_phone"
  | "event_telegram"
  | "city"
  | "location"
  | "price_level"
  | "average_check"
  | "hours"
  | "photos";

export const FIELD_ORDER: HistoryField[] = [
  "name",
  "venue_type",
  "description",
  "cuisine",
  "city",
  "address",
  "location",
  "phone",
  "email",
  "website",
  "event_phone",
  "event_telegram",
  "hours",
  "price_level",
  "average_check",
  "photos",
];

const FIELD_ALIASES: Record<string, HistoryField> = {
  hours_text: "hours",
  opening_hours: "hours",
  city_id: "city",
  latitude: "location",
  longitude: "location",
  lat: "location",
  lng: "location",
};

export function normalizeField(key: string): HistoryField | null {
  const field = FIELD_ALIASES[key] ?? key;
  return (FIELD_ORDER as string[]).includes(field) ? (field as HistoryField) : null;
}

/** Known fields in display order, without duplicates; unknown keys are kept at the end as they are. */
export function normalizeFields(keys: readonly string[] | null | undefined): string[] {
  const known = new Set<HistoryField>();
  const unknown: string[] = [];
  for (const key of keys ?? []) {
    const field = normalizeField(key);
    if (field) known.add(field);
    else if (key && !unknown.includes(key)) unknown.push(key);
  }
  return [...FIELD_ORDER.filter((field) => known.has(field)), ...unknown];
}

export type HistoryPhoto = { url: string; removed: boolean };

export type HistoryEntry = {
  id: string;
  /** The cabinet application the entry belongs to. */
  appId: string;
  /** Instant in ms. */
  at: number;
  action: string;
  known: boolean;
  category: HistoryCategory;
  tone: HistoryTone;
  target: HistoryTarget;
  actor: HistoryActor;
  /** The author's name as the journal stored it (empty for the system). */
  actorName: string;
  /** What the action was about: a booking line, a dish, a person, a role ("" when none). */
  targetLabel: string;
  /** Profile entries: normalized field keys (see normalizeFields). Photo actions carry none: the title says it. */
  fields: string[];
  /**
   * What changed, "was → became": venue entries always, profile entries since BACKEND_TASKS №34
   * (older ones carry field names only, see `fields`).
   */
  changes: VenueActivityChange[];
  /** Photos added or taken down (PHOTO_ADDED / _REMOVED since №34, change requests since №49). */
  photos: HistoryPhoto[];
  /** The change request a PROFILE_CHANGE_* entry belongs to ("" for older entries: see linkChangeRequests). */
  changeRequestId: string;
  source: "venue" | "profile";
  note: string;
};

/** Who did it, from the owner's point of view. */
export function actorOf(actor: Pick<VenueActivity["actor"], "role" | "user_id">, ownerId: string): HistoryActor {
  if (actor.role === "admin") return "seatiko";
  if (actor.role === "system" || !actor.user_id) return "system";
  if (actor.user_id === ownerId) return "owner";
  if (actor.role === "guest") return "guest";
  return "staff";
}

/** One journal row of the venue `appId` as a feed entry; null when its date is broken. */
export function toHistoryEntry(raw: VenueActivity, ownerId: string, appId: string): HistoryEntry | null {
  const at = Date.parse(raw.created_at);
  if (!Number.isFinite(at)) return null;
  const meta = actionMeta(raw.action);
  const profile = raw.source === "profile";
  const photo = meta.category === "photos";
  const all = raw.changes ?? [];
  // Photo changes carry a URL on one side; they show as thumbnails, not as "was → became" rows.
  const photos = all.flatMap((c): HistoryPhoto[] =>
    c.field !== "photos" ? [] : typeof c.after === "string" ? [{ url: c.after, removed: false }] : typeof c.before === "string" ? [{ url: c.before, removed: true }] : [],
  );
  const changes = all.filter((c) => c.field !== "photos" || !photos.length);
  // Profile entries before №34 list field names with empty values.
  const valued = changes.some((c) => (c.before ?? null) !== null || (c.after ?? null) !== null);
  return {
    id: raw.id,
    appId,
    at,
    action: raw.action,
    known: isKnownAction(raw.action),
    category: meta.category,
    tone: meta.tone,
    target: meta.target,
    actor: actorOf(raw.actor ?? { role: "system", user_id: "" }, ownerId),
    actorName: (raw.actor?.name ?? "").trim(),
    // The profile journal names the venue as its target; the feed already shows the venue.
    targetLabel: profile ? "" : (raw.target_label ?? "").trim(),
    fields: profile && !photo ? normalizeFields(all.map((c) => c.field)).filter((f) => f !== "photos" || !photos.length) : [],
    changes: photo || (profile && !valued) ? [] : changes,
    photos,
    changeRequestId: raw.change_request_id ?? "",
    source: profile ? "profile" : "venue",
    note: (raw.note ?? "").trim(),
  };
}

/** Newest first; ties keep a stable order by id so the list does not jump on refresh. */
export function sortEntries<T extends { at: number; id: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
}

/* ---------- Change requests ---------- */

/** The request row is written a few ms before its journal entry, in the same transaction. */
const REQUEST_MATCH_MS = 5_000;

/**
 * Pairs journal entries with the owner's change requests. Entries since BACKEND_TASKS №34 name their
 * request (`changeRequestId`); older ones are matched:
 * - PROFILE_CHANGE_REQUESTED ↔ the request of the same venue created within a few seconds;
 * - PROFILE_CHANGE_APPROVED / _REJECTED ↔ the only request of that venue with that outcome
 *   (and, for a rejection, the same note) created before it and not paired yet.
 * When more than one request fits, the entry stays unpaired rather than guessing.
 */
export function linkChangeRequests(
  entries: HistoryEntry[],
  requests: ProfileChangeRequest[],
): Map<string, ProfileChangeRequest> {
  const links = new Map<string, ProfileChangeRequest>();
  const used = new Set<string>();
  const reviewed = new Set<string>();
  const byId = new Map(requests.map((request) => [request.id, request]));
  for (const entry of entries) {
    const request = entry.changeRequestId ? byId.get(entry.changeRequestId) : undefined;
    if (!request) continue;
    links.set(entry.id, request);
    (entry.action === "PROFILE_CHANGE_REQUESTED" ? used : reviewed).add(request.id);
  }
  const parsed = requests
    .map((request) => ({ request, at: Date.parse(request.created_at) }))
    .filter((row) => Number.isFinite(row.at));
  const chronological = [...entries].sort((a, b) => a.at - b.at);

  for (const entry of chronological) {
    if (entry.action !== "PROFILE_CHANGE_REQUESTED" || entry.changeRequestId) continue;
    let best: { request: ProfileChangeRequest; gap: number } | null = null;
    for (const row of parsed) {
      if (row.request.application_id !== entry.appId || used.has(row.request.id)) continue;
      const gap = Math.abs(entry.at - row.at);
      if (gap <= REQUEST_MATCH_MS && (!best || gap < best.gap)) best = { request: row.request, gap };
    }
    if (best) {
      links.set(entry.id, best.request);
      used.add(best.request.id);
    }
  }

  for (const entry of chronological) {
    if (entry.changeRequestId) continue;
    const status =
      entry.action === "PROFILE_CHANGE_APPROVED" ? "APPROVED" : entry.action === "PROFILE_CHANGE_REJECTED" ? "REJECTED" : null;
    if (!status) continue;
    const fits = parsed.filter(
      (row) =>
        row.request.application_id === entry.appId &&
        row.request.status === status &&
        row.at <= entry.at &&
        !reviewed.has(row.request.id) &&
        (status !== "REJECTED" || !entry.note || (row.request.note ?? "").trim() === entry.note),
    );
    if (fits.length === 1) {
      links.set(entry.id, fits[0].request);
      reviewed.add(fits[0].request.id);
    }
  }
  return links;
}

export type PatchRow = { field: HistoryField; value: unknown };

/** The requested values of a change request, one row per field in display order. */
export function patchRows(patch: ApplicationUpdate | null | undefined): PatchRow[] {
  if (!patch) return [];
  const rows = new Map<HistoryField, unknown>();
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    const field = normalizeField(key);
    if (!field) continue;
    if (field === "location") {
      const point = (rows.get("location") as { lat?: number; lng?: number } | undefined) ?? {};
      if (key === "lat" || key === "latitude") point.lat = Number(value);
      else point.lng = Number(value);
      rows.set("location", point);
    } else {
      rows.set(field, value);
    }
  }
  return FIELD_ORDER.filter((field) => rows.has(field)).map((field) => ({ field, value: rows.get(field) }));
}

/** Long texts (a description) are cut for the feed. */
export function clip(value: string, max = 140): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/* ---------- Venue changes ("was → became") ---------- */

/** Words the change values are written with, in the current language. */
export type ChangeValueCopy = {
  yes: string;
  no: string;
  empty: string;
  /** A booking rule reset to the platform default (null, BACKEND_TASKS №42). */
  byDefault: string;
  /** "{n} мин" */
  minutes: string;
  /** "{n} дн." */
  days: string;
  /** "{n} MDL" */
  money: string;
  /** "{n} прав" */
  permissions: string;
  /** A custom role whose key carries no name. */
  customRole: string;
  /** Booking, table, team and shift statuses by code. */
  statuses: Record<string, string>;
  /** Preset role names by key. */
  roles: Record<string, string>;
};

/** Booking rules whose null means "the platform default". */
const RULE_FIELDS = new Set([
  "booking_interval_min",
  "hold_minutes",
  "preorder_lead_min",
  "session_start_before_min",
  "release_before_min",
  "max_late_arrival_min",
  "confirm_min_guests",
  "waitlist_call_min",
  "booking_horizon_days",
  "min_notice_min",
  "min_party_size",
  "max_party_size",
  "turnover_buffer_min",
  "free_cancel_before_min",
  "no_show_limit",
  "no_show_limit_action",
  "visit_duration_min",
  "max_visit_duration_min",
]);

/** A booking rule: its null is a value ("by default"), not "nothing yet". */
export const isRuleField = (field: string) => RULE_FIELDS.has(field);

/** Fields whose values mean nothing to a reader (ids): the row shows that they changed, not the values. */
export const OPAQUE_FIELDS = new Set(["table_ids"]);

const fillN = (template: string, n: number | string) => template.replace("{n}", String(n));

/** One side of a venue change as text: statuses, roles, minutes, money, dates and yes/no in words. */
export function formatChangeValue(field: string, value: unknown, copy: ChangeValueCopy, locale: string, timeZone = VENUE_TIME_ZONE): string {
  if (value === null || value === undefined || value === "") return RULE_FIELDS.has(field) ? copy.byDefault : copy.empty;
  if (typeof value === "boolean") return value ? copy.yes : copy.no;
  if (field === "status") return copy.statuses[String(value)] ?? String(value);
  if (field === "role" || field === "previous_owner_role") {
    const key = String(value);
    return copy.roles[key] ?? (key.startsWith("custom-") ? copy.customRole : key);
  }
  if (field === "permissions" && Array.isArray(value)) return fillN(copy.permissions, value.length);
  if ((field === "price" || field === "deposit_amount") && typeof value === "number") return fillN(copy.money, value);
  if (field === "booking_horizon_days" && typeof value === "number") return fillN(copy.days, value);
  if (field === "no_show_limit" && typeof value === "number") return String(value);
  if (field === "no_show_limit_action") return String(value);
  if (/_min$|^hold_minutes$/.test(field) && typeof value === "number") return fillN(copy.minutes, value);
  if ((field === "reserved_for" || field === "expected_arrival") && typeof value === "string") {
    const at = Date.parse(value);
    if (Number.isFinite(at)) {
      return new Intl.DateTimeFormat(locale, { timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
    }
  }
  if (Array.isArray(value)) return value.map(String).join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return clip(String(value));
}

/* ---------- Filters ---------- */

export type HistoryPeriod = "all" | "today" | "7d" | "30d" | "90d";
export type HistoryWho = "all" | HistoryActor;
export type HistoryCategoryFilter = "all" | HistoryCategory;

export type HistoryFilters = {
  category: HistoryCategoryFilter;
  who: HistoryWho;
  period: HistoryPeriod;
  query: string;
};

export const DEFAULT_HISTORY_FILTERS: HistoryFilters = { category: "all", who: "all", period: "all", query: "" };

const PERIOD_DAYS: Record<Exclude<HistoryPeriod, "all">, number> = { today: 1, "7d": 7, "30d": 30, "90d": 90 };

/** First venue day ("YYYY-MM-DD") the period includes, or null for all time. */
export function periodFirstDay(period: HistoryPeriod, now: number, timeZone = VENUE_TIME_ZONE): string | null {
  if (period === "all") return null;
  return addDays(dayKey(now, timeZone), 1 - PERIOD_DAYS[period]);
}

export function filtersActive(filters: HistoryFilters): boolean {
  return (
    filters.category !== "all" || filters.who !== "all" || filters.period !== "all" || filters.query.trim() !== ""
  );
}

/**
 * Entries that pass every filter. `textOf` gives the visible text of an entry
 * (title, people, fields, values, note, venue) for the search.
 */
export function filterEntries<T extends HistoryEntry>(
  list: T[],
  filters: HistoryFilters,
  now: number,
  textOf: (entry: T) => string,
  timeZone = VENUE_TIME_ZONE,
): T[] {
  const firstDay = periodFirstDay(filters.period, now, timeZone);
  const words = normalizeSearch(filters.query).split(/\s+/).filter(Boolean);
  return list.filter((entry) => {
    if (filters.category !== "all" && entry.category !== filters.category) return false;
    if (filters.who !== "all" && entry.actor !== filters.who) return false;
    if (firstDay && dayKey(entry.at, timeZone) < firstDay) return false;
    if (words.length) {
      const haystack = normalizeSearch(textOf(entry));
      if (!words.every((word) => haystack.includes(word))) return false;
    }
    return true;
  });
}

export function countBy<T, K extends string>(list: T[], key: (item: T) => K): Partial<Record<K, number>> {
  const out: Partial<Record<K, number>> = {};
  for (const item of list) {
    const k = key(item);
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

export type HistoryDayGroup<T> = { day: string; entries: T[] };

/** Consecutive days of an already sorted list (newest first), by the venue calendar. */
export function groupEntriesByDay<T extends { at: number }>(list: T[], timeZone = VENUE_TIME_ZONE): HistoryDayGroup<T>[] {
  const groups: HistoryDayGroup<T>[] = [];
  for (const entry of list) {
    const day = dayKey(entry.at, timeZone);
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.entries.push(entry);
    else groups.push({ day, entries: [entry] });
  }
  return groups;
}

/* ---------- Export ---------- */

function csvCell(value: string): string {
  // Leading = + - @ would run as a formula in a spreadsheet.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",;\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** CSV with a BOM so Excel opens Cyrillic and Romanian letters correctly. */
export function toCsv(rows: string[][]): string {
  return `﻿${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
