/**
 * Platform admin console helpers: filters, money, CRM labels and attention items.
 * Pure functions only; the page lives in app/admin/page.tsx.
 */
import type {
  AdminCompany,
  AdminCRMStatus,
  AdminOrderRow,
  AdminOverview,
  AdminOverviewFigures,
  AdminOverviewTrend,
  AdminPerson,
  AdminReservationRow,
  ApplicationStatus,
  PlatformAuditEntry,
  ProfileChangeRequest,
  VenueActivityChange,
  VenueApplication,
} from "@/lib/api";
import { normalizeSearch } from "@/lib/cabinet-bookings";

export type OverviewPeriodPreset = "7d" | "30d" | "90d";
export type ActivityFeed = "venues" | "platform";
export const OVERVIEW_PERIODS: OverviewPeriodPreset[] = ["7d", "30d", "90d"];

export type AdminSection =
  | "overview"
  | "moderation"
  | "changes"
  | "companies"
  | "people"
  | "reservations"
  | "orders"
  | "activity"
  | "crm";

export const ADMIN_SECTIONS: AdminSection[] = [
  "overview",
  "moderation",
  "changes",
  "companies",
  "people",
  "reservations",
  "orders",
  "activity",
  "crm",
];

export function isAdminSection(value: string): value is AdminSection {
  return (ADMIN_SECTIONS as string[]).includes(value);
}

/** `queue` = SUBMITTED + UNDER_REVIEW (matches the moderation nav badge). */
export type AppFilter = ApplicationStatus | "" | "queue";
export type RoleFilter = "" | "guest" | "restaurant" | "staff" | "admin";
export type ReservationFilter = "" | "active" | "upcoming" | "past";
export type ChangeStatusFilter = "" | "PENDING" | "APPROVED" | "REJECTED";
export type OrderStatusFilter = "" | "PAID" | "PREPARING" | "READY" | "SERVED" | "CANCELLED";
export type OrderPaidFilter = "" | "paid" | "unpaid";

/** Profile fields that need an extra confirmation before approving a change request. */
export const CRITICAL_CHANGE_FIELDS = new Set(["name", "address", "location", "phone", "lat", "lng"]);

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Demo order ids share an `order-de…` prefix; prefer the trailing unique slice. */
export function formatOrderId(id: string): string {
  const bare = id.replace(/^order[-_]?/i, "");
  const slice = (bare.length >= 6 ? bare : id).slice(-8);
  return `#${slice}`;
}

export function requestAgeMs(iso: string | null | undefined, now: number): number | null {
  if (!iso) return null;
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return null;
  return Math.max(0, now - at);
}

/** SLA level for moderation / change-request age: warn after 1 day, danger after 3. */
export function slaLevel(ageMs: number | null): "ok" | "warn" | "danger" | null {
  if (ageMs === null) return null;
  if (ageMs >= 3 * DAY_MS) return "danger";
  if (ageMs >= 1 * DAY_MS) return "warn";
  return "ok";
}

export function sortByOldestCreated<T extends { created_at?: string; submitted_at?: string | null }>(
  rows: T[],
): T[] {
  return [...rows].sort((a, b) => {
    const aAt = Date.parse(a.submitted_at || a.created_at || "") || 0;
    const bAt = Date.parse(b.submitted_at || b.created_at || "") || 0;
    return aAt - bAt;
  });
}

export function filterChangeRequests(
  rows: ProfileChangeRequest[],
  query: string,
  status: ChangeStatusFilter,
  nameOf: (c: ProfileChangeRequest) => string,
): ProfileChangeRequest[] {
  const q = normalizeSearch(query);
  return rows.filter((row) => {
    if (status && row.status !== status) return false;
    if (!q) return true;
    return normalizeSearch(
      [
        nameOf(row),
        row.application_id,
        row.owner_name ?? "",
        row.owner_user_id,
        row.status,
        row.note ?? "",
        row.reviewed_by_name ?? "",
      ].join(" "),
    ).includes(q);
  });
}

export function changeHasCriticalFields(row: ProfileChangeRequest): boolean {
  const fromChanges = (row.changes ?? []).some((c) => CRITICAL_CHANGE_FIELDS.has(c.field));
  if (fromChanges) return true;
  const patch = row.patch ?? {};
  return Boolean(patch.name || patch.address || patch.phone || patch.lat != null || patch.lng != null);
}

export function filterOrdersByStatus(
  rows: AdminOrderRow[],
  query: string,
  nameOf: (o: AdminOrderRow) => string,
  status: OrderStatusFilter,
  paid: OrderPaidFilter,
): AdminOrderRow[] {
  return filterOrders(rows, query, nameOf).filter((o) => {
    if (status && o.status !== status) return false;
    if (paid === "paid" && !o.paid) return false;
    if (paid === "unpaid" && o.paid) return false;
    return true;
  });
}

/** Apply the moderation status dropdown, including the active queue preset. */
export function applyAppFilter(apps: VenueApplication[], filter: AppFilter): VenueApplication[] {
  if (!filter) return apps;
  if (filter === "queue") return pendingApplications(apps);
  return apps.filter((a) => a.status === filter);
}

export function formatMoney(value: number, locale: string): string {
  return `${value.toLocaleString(locale)} MDL`;
}

export function personName(p: Pick<AdminPerson, "display_name" | "first_name" | "last_name" | "email">): string {
  const full = `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim();
  return p.display_name?.trim() || full || p.email;
}

export function filterPeople(people: AdminPerson[], query: string, role: RoleFilter): AdminPerson[] {
  const q = normalizeSearch(query);
  return people.filter((p) => {
    if (role && p.role !== role) return false;
    if (!q) return true;
    return normalizeSearch([p.email, p.display_name, p.first_name, p.last_name, p.role, p.phone ?? ""].join(" ")).includes(q);
  });
}

export function filterCompanies(companies: AdminCompany[], query: string, nameOf: (c: AdminCompany) => string): AdminCompany[] {
  const q = normalizeSearch(query);
  if (!q) return companies;
  return companies.filter((c) =>
    normalizeSearch([nameOf(c), c.owner_email, c.owner_name, c.email, c.status, c.phone, ...(c.cuisine ?? [])].join(" ")).includes(q),
  );
}

export function filterReservations(
  rows: AdminReservationRow[],
  query: string,
  filter: ReservationFilter,
  now: number,
  nameOf: (r: AdminReservationRow) => string,
): AdminReservationRow[] {
  const q = normalizeSearch(query);
  return rows.filter((r) => {
    const at = new Date(r.reserved_for).getTime();
    const active = !["CANCELLED", "NO_SHOW", "COMPLETED", "SEATED"].includes(r.status) && at >= now - 3 * 60 * 60 * 1000;
    if (filter === "active" && !active) return false;
    if (filter === "upcoming" && !(at >= now)) return false;
    if (filter === "past" && !(at < now)) return false;
    if (!q) return true;
    return normalizeSearch([nameOf(r), r.guest_name, r.guest_email, r.status, r.source ?? ""].join(" ")).includes(q);
  });
}

export function filterOrders(
  rows: AdminOrderRow[],
  query: string,
  nameOf: (o: AdminOrderRow) => string,
): AdminOrderRow[] {
  const q = normalizeSearch(query);
  if (!q) return rows;
  return rows.filter((o) =>
    normalizeSearch([nameOf(o), o.guest_name, o.guest_email, o.status, o.id].join(" ")).includes(q),
  );
}

export function pendingApplications(apps: VenueApplication[]): VenueApplication[] {
  return apps.filter((a) => a.status === "SUBMITTED" || a.status === "UNDER_REVIEW");
}

/** Client filter for /admin Модерация: venue name, contacts, status, reject reason, owner. */
export function filterApplications(
  apps: VenueApplication[],
  query: string,
  nameOf: (a: VenueApplication) => string,
  ownerNameOf?: (a: VenueApplication) => string,
): VenueApplication[] {
  const q = normalizeSearch(query);
  if (!q) return apps;
  return apps.filter((a) =>
    normalizeSearch(
      [
        nameOf(a),
        a.phone,
        a.email,
        a.status,
        a.reject_reason ?? "",
        a.address?.ru ?? "",
        a.address?.en ?? "",
        a.address?.ro ?? "",
        ownerNameOf?.(a) ?? "",
        a.owner_user_id,
      ].join(" "),
    ).includes(q),
  );
}

export const VENUE_MODERATION_ACTIONS = new Set([
  "APPLICATION_SUBMITTED",
  "REVIEW_STARTED",
  "APPLICATION_APPROVED",
  "APPLICATION_REJECTED",
  "APPLICATION_PUBLISHED",
  "APPLICATION_WITHDRAWN",
  "VENUE_SUSPENDED",
  "VENUE_RESTORED",
]);

export function openChangeRequests(rows: ProfileChangeRequest[]): ProfileChangeRequest[] {
  return rows.filter((r) => r.status === "PENDING");
}

export type AttentionItem = {
  id: string;
  section: AdminSection;
  count: number;
  kind: "moderation" | "changes" | "crm";
};

export function attentionItems(overview: AdminOverview | null, crm: AdminCRMStatus | null): AttentionItem[] {
  const items: AttentionItem[] = [];
  if (overview?.applications_pending) {
    items.push({ id: "moderation", section: "moderation", count: overview.applications_pending, kind: "moderation" });
  }
  if (overview?.change_requests_open) {
    items.push({ id: "changes", section: "changes", count: overview.change_requests_open, kind: "changes" });
  }
  // Waiter-call alerts stay out of the admin console: there is no admin screen for them.
  if (crm && crm.enabled && !crm.healthy && !crm.running) {
    items.push({ id: "crm", section: "crm", count: 1, kind: "crm" });
  }
  return items;
}

export type CrmHealth = "checking" | "off" | "syncing" | "ok" | "error" | "waiting";

export function crmHealth(status: AdminCRMStatus | null): CrmHealth {
  if (!status) return "checking";
  if (!status.enabled) return "off";
  if (status.running) return "syncing";
  if (status.healthy) return "ok";
  return status.last_error ? "error" : "waiting";
}

export const CHANGE_FIELD_KEYS = [
  "name",
  "description",
  "address",
  "cuisine",
  "venue_type",
  "phone",
  "email",
  "website",
  "city",
  "location",
  "price_level",
  "average_check",
  "hours",
] as const;

export function changeText(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (Array.isArray(value)) return value.join(", ") || "—";
  if (typeof value === "object") {
    const v = value as Record<string, unknown>;
    if ("lat" in v && "lng" in v) return `${Number(v.lat).toFixed(5)}, ${Number(v.lng).toFixed(5)}`;
    if ("ru" in v || "en" in v || "ro" in v) return String(v.ru || v.en || v.ro || "—");
    return JSON.stringify(value);
  }
  return String(value);
}

/** Action codes whose localized label (or code) contains the search string. */
export function matchingActivityActions(query: string, labels: Record<string, string>): string[] {
  const q = normalizeSearch(query);
  if (!q) return [];
  return Object.entries(labels)
    .filter(([code, label]) => normalizeSearch(label).includes(q) || normalizeSearch(code).includes(q))
    .map(([code]) => code);
}

/** before/after objects from the platform journal → the same field rows the venue journal uses. */
export function auditFieldChanges(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
): VenueActivityChange[] {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  return [...keys]
    .sort((a, b) => a.localeCompare(b))
    .map((field) => ({ field, before: before?.[field] ?? null, after: after?.[field] ?? null }));
}

/** Client-side search over a loaded platform audit page (actor, note, target, action code/label). */
export function filterPlatformAudit(
  rows: PlatformAuditEntry[],
  query: string,
  labels: Record<string, string>,
): PlatformAuditEntry[] {
  const q = normalizeSearch(query);
  if (!q) return rows;
  return rows.filter((row) =>
    normalizeSearch(
      [
        row.action,
        labels[row.action] ?? "",
        row.actor_name,
        row.actor_email ?? "",
        row.actor_role,
        row.target_type,
        row.target_id ?? "",
        row.note ?? "",
        JSON.stringify(row.before ?? {}),
        JSON.stringify(row.after ?? {}),
      ].join(" "),
    ).includes(q),
  );
}

export function trendTone(trend: AdminOverviewTrend | undefined, upIsGood = true): "up" | "down" | "flat" | "none" {
  if (!trend) return "none";
  if (trend.delta === 0) return "flat";
  return (trend.delta > 0) === upIsGood ? "up" : "down";
}

export function trendArrow(trend: AdminOverviewTrend | undefined): "" | "↑" | "↓" | "→" {
  if (!trend) return "";
  if (trend.delta > 0) return "↑";
  if (trend.delta < 0) return "↓";
  return "→";
}

/** Prefer period figures when the overview was loaded with ?period=. */
export function overviewStat(
  overview: AdminOverview,
  key: keyof AdminOverviewFigures,
  fallback: number,
): { value: number; trend?: AdminOverviewTrend } {
  const value = overview.figures ? overview.figures[key] : fallback;
  return { value, ...(overview.trends?.[key] ? { trend: overview.trends[key] } : {}) };
}
