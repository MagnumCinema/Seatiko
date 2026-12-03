/**
 * Platform admin console helpers: filters, money, CRM labels and attention items.
 * Pure functions only; the page lives in app/admin/page.tsx.
 */
import type {
  AdminCompany,
  AdminCRMStatus,
  AdminOrderRow,
  AdminOverview,
  AdminPerson,
  AdminReservationRow,
  ApplicationStatus,
  ProfileChangeRequest,
  VenueApplication,
} from "@/lib/api";
import { normalizeSearch } from "@/lib/cabinet-bookings";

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

export type AppFilter = ApplicationStatus | "";
export type RoleFilter = "" | "guest" | "restaurant" | "staff" | "admin";
export type ReservationFilter = "" | "active" | "upcoming" | "past";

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
]);

export function openChangeRequests(rows: ProfileChangeRequest[]): ProfileChangeRequest[] {
  return rows.filter((r) => r.status === "PENDING");
}

export type AttentionItem = {
  id: string;
  section: AdminSection;
  count: number;
  kind: "moderation" | "changes" | "calls" | "crm";
};

export function attentionItems(overview: AdminOverview | null, crm: AdminCRMStatus | null): AttentionItem[] {
  const items: AttentionItem[] = [];
  if (overview?.applications_pending) {
    items.push({ id: "moderation", section: "moderation", count: overview.applications_pending, kind: "moderation" });
  }
  if (overview?.change_requests_open) {
    items.push({ id: "changes", section: "changes", count: overview.change_requests_open, kind: "changes" });
  }
  if (overview?.waiter_calls_pending) {
    items.push({ id: "calls", section: "overview", count: overview.waiter_calls_pending, kind: "calls" });
  }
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
