import { describe, expect, it } from "vitest";
import {
  applyAppFilter,
  attentionItems,
  auditFieldChanges,
  changeHasCriticalFields,
  changeText,
  crmHealth,
  filterChangeRequests,
  filterCompanies,
  filterOrders,
  filterOrdersByStatus,
  filterPeople,
  filterPlatformAudit,
  filterReservations,
  formatMoney,
  formatOrderId,
  isAdminSection,
  filterApplications,
  matchingActivityActions,
  openChangeRequests,
  overviewStat,
  pendingApplications,
  personName,
  requestAgeMs,
  slaLevel,
  sortByOldestCreated,
  trendArrow,
  trendTone,
  DAY_MS,
  VENUE_MODERATION_ACTIONS,
} from "./admin-console";
import type {
  AdminCompany,
  AdminCRMStatus,
  AdminOrderRow,
  AdminOverview,
  AdminPerson,
  AdminReservationRow,
  PlatformAuditEntry,
  ProfileChangeRequest,
  VenueApplication,
} from "./api";

const person = (partial: Partial<AdminPerson>): AdminPerson => ({
  id: "1",
  email: "a@b.md",
  first_name: "Ion",
  last_name: "Popa",
  display_name: "",
  role: "guest",
  locale: "ru",
  created_at: "2026-01-01T00:00:00Z",
  crm_object: "People",
  ...partial,
});

describe("admin-console", () => {
  it("recognises admin sections", () => {
    expect(isAdminSection("overview")).toBe(true);
    expect(isAdminSection("nope")).toBe(false);
  });

  it("formats money and person names", () => {
    expect(formatMoney(1200, "en-GB")).toMatch(/1[,.]200 MDL/);
    expect(personName(person({ display_name: "Ada" }))).toBe("Ada");
    expect(personName(person({ display_name: "", first_name: "", last_name: "" }))).toBe("a@b.md");
  });

  it("filters people by role and query", () => {
    const list = [
      person({ id: "1", role: "guest", email: "guest@x.md" }),
      person({ id: "2", role: "admin", email: "admin@x.md", display_name: "Admin" }),
    ];
    expect(filterPeople(list, "", "admin")).toHaveLength(1);
    expect(filterPeople(list, "guest@", "")).toHaveLength(1);
  });

  it("filters companies, reservations and orders", () => {
    const companies: AdminCompany[] = [
      {
        application_id: "a1",
        name: { ru: "Cafe", en: "Cafe", ro: "Cafe" },
        status: "PUBLISHED",
        owner_email: "o@x.md",
        owner_name: "O",
        phone: "",
        email: "",
        city_id: "balti",
        average_check: 0,
        cuisine: ["italian"],
        updated_at: "",
        crm_object: "Companies",
      },
    ];
    expect(filterCompanies(companies, "ital", (c) => c.name.ru)).toHaveLength(1);
    expect(filterCompanies(companies, "sushi", (c) => c.name.ru)).toHaveLength(0);

    const now = Date.parse("2026-12-02T12:00:00Z");
    const rows: AdminReservationRow[] = [
      {
        id: "r1",
        venue_id: "v",
        venue_name: { ru: "Cafe", en: "Cafe", ro: "Cafe" },
        table_id: "t",
        table_number: 1,
        guest_id: "g",
        guest_name: "Guest",
        guest_email: "g@x.md",
        guests: 2,
        reserved_for: "2026-12-02T18:00:00Z",
        status: "CONFIRMED",
        created_at: "",
        crm_object: "Reservations",
      },
      {
        id: "r2",
        venue_id: "v",
        venue_name: { ru: "Cafe", en: "Cafe", ro: "Cafe" },
        table_id: "t",
        table_number: 2,
        guest_id: "g",
        guest_name: "Old",
        guest_email: "old@x.md",
        guests: 2,
        reserved_for: "2026-12-01T10:00:00Z",
        status: "COMPLETED",
        created_at: "",
        crm_object: "Reservations",
      },
    ];
    expect(filterReservations(rows, "", "upcoming", now, (r) => r.venue_name.ru)).toHaveLength(1);
    expect(filterReservations(rows, "old@", "past", now, (r) => r.venue_name.ru)).toHaveLength(1);

    const orders: AdminOrderRow[] = [
      {
        id: "ord-12345678",
        session_id: "s",
        user_id: "u",
        guest_name: "G",
        guest_email: "g@x.md",
        venue_id: "v",
        venue_name: { ru: "Cafe", en: "Cafe", ro: "Cafe" },
        items: [],
        status: "PAID",
        total: 10,
        paid: true,
        created_at: "",
        updated_at: "",
      },
    ];
    expect(filterOrders(orders, "ord-123", (o) => o.venue_name.ru)).toHaveLength(1);
  });

  it("builds attention items and CRM health", () => {
    const overview: AdminOverview = {
      users_total: 10,
      guests_total: 5,
      owners_total: 2,
      staff_total: 3,
      venues_published: 1,
      applications_pending: 2,
      reservations_active: 1,
      reservations_total: 4,
      orders_total: 3,
      orders_paid: 2,
      revenue_paid_mdl: 100,
      waiter_calls_pending: 1,
      change_requests_open: 3,
      reservations_by_status: {},
      orders_by_status: {},
    };
    const crm: AdminCRMStatus = {
      enabled: true,
      healthy: false,
      last_error: "timeout",
      crm_url: "/crm",
    };
    expect(attentionItems(overview, crm).map((i) => i.kind)).toEqual(["moderation", "changes", "crm"]);
    expect(crmHealth(null)).toBe("checking");
    expect(crmHealth({ enabled: false, healthy: false, crm_url: "/crm" })).toBe("off");
    expect(crmHealth({ enabled: true, healthy: true, crm_url: "/crm" })).toBe("ok");
    expect(crmHealth(crm)).toBe("error");
  });

  it("formats order ids and SLA age", () => {
    expect(formatOrderId("order-demo-abc12345")).toBe("#abc12345");
    expect(formatOrderId("order-demo-1")).toBe("#demo-1");
    expect(slaLevel(null)).toBe(null);
    expect(slaLevel(12 * 60 * 60 * 1000)).toBe("ok");
    expect(slaLevel(2 * DAY_MS)).toBe("warn");
    expect(slaLevel(4 * DAY_MS)).toBe("danger");
    expect(requestAgeMs("2026-12-01T00:00:00Z", Date.parse("2026-12-03T00:00:00Z"))).toBe(2 * DAY_MS);
  });

  it("filters queue apps, change requests and orders with status", () => {
    const apps = [
      { status: "SUBMITTED", created_at: "2026-12-03T00:00:00Z" },
      { status: "UNDER_REVIEW", created_at: "2026-12-01T00:00:00Z" },
      { status: "PUBLISHED", created_at: "2026-11-01T00:00:00Z" },
    ] as VenueApplication[];
    expect(applyAppFilter(apps, "queue")).toHaveLength(2);
    expect(sortByOldestCreated(applyAppFilter(apps, "queue"))[0].status).toBe("UNDER_REVIEW");

    const changes = [
      { id: "1", status: "PENDING", application_id: "a", owner_user_id: "u", created_at: "", patch: { phone: "+373" } },
      { id: "2", status: "APPROVED", application_id: "b", owner_user_id: "u", created_at: "", patch: {}, application_name: { ru: "Cafe", en: "Cafe", ro: "Cafe" } },
    ] as ProfileChangeRequest[];
    expect(filterChangeRequests(changes, "", "PENDING", (c) => c.application_name?.ru ?? "")).toHaveLength(1);
    expect(filterChangeRequests(changes, "cafe", "", (c) => c.application_name?.ru ?? "")).toHaveLength(1);
    expect(changeHasCriticalFields(changes[0])).toBe(true);

    const orders: AdminOrderRow[] = [
      {
        id: "ord-1",
        session_id: "s",
        user_id: "u",
        guest_name: "G",
        guest_email: "g@x.md",
        venue_id: "v",
        venue_name: { ru: "Cafe", en: "Cafe", ro: "Cafe" },
        items: [],
        status: "PAID",
        total: 10,
        paid: true,
        created_at: "",
        updated_at: "",
      },
      {
        id: "ord-2",
        session_id: "s",
        user_id: "u",
        guest_name: "G2",
        guest_email: "g2@x.md",
        venue_id: "v",
        venue_name: { ru: "Bar", en: "Bar", ro: "Bar" },
        items: [],
        status: "PREPARING",
        total: 5,
        paid: false,
        created_at: "",
        updated_at: "",
      },
    ];
    expect(filterOrdersByStatus(orders, "", (o) => o.venue_name.ru, "PAID", "")).toHaveLength(1);
    expect(filterOrdersByStatus(orders, "", (o) => o.venue_name.ru, "", "unpaid")).toHaveLength(1);
  });

  it("filters pending applications and open change requests", () => {
    const apps = [
      { status: "SUBMITTED" },
      { status: "PUBLISHED" },
      { status: "UNDER_REVIEW" },
    ] as VenueApplication[];
    expect(pendingApplications(apps)).toHaveLength(2);
    const changes = [{ status: "PENDING" }, { status: "APPROVED" }] as ProfileChangeRequest[];
    expect(openChangeRequests(changes)).toHaveLength(1);
  });

  it("renders change diffs", () => {
    expect(changeText(null)).toBe("—");
    expect(changeText(["a", "b"])).toBe("a, b");
    expect(changeText({ ru: "Кафе", en: "Cafe" })).toBe("Кафе");
    expect(changeText({ lat: 47.76, lng: 27.91 })).toMatch(/47\.76000/);
  });

  it("matches localized activity actions for search", () => {
    const labels = {
      PROFILE_CHANGE_REQUESTED: "Отправлен запрос на изменение профиля",
      RESERVATION_NO_SHOW: "Гость не пришёл",
    };
    expect(matchingActivityActions("запрос", labels)).toEqual(["PROFILE_CHANGE_REQUESTED"]);
    expect(matchingActivityActions("NO_SHOW", labels)).toEqual(["RESERVATION_NO_SHOW"]);
    expect(matchingActivityActions("xyz", labels)).toEqual([]);
  });

  it("filters applications for moderation search", () => {
    const apps = [
      { id: "1", status: "SUBMITTED", phone: "+373 1", email: "a@x.md", name: { ru: "Cafe", en: "Cafe", ro: "Cafe" }, address: { ru: "", en: "", ro: "" }, owner_user_id: "u1" },
      { id: "2", status: "REJECTED", phone: "", email: "b@x.md", name: { ru: "Bar", en: "Bar", ro: "Bar" }, address: { ru: "", en: "", ro: "" }, owner_user_id: "u2", reject_reason: "мало фото" },
    ] as VenueApplication[];
    expect(filterApplications(apps, "cafe", (a) => a.name.ru)).toHaveLength(1);
    expect(filterApplications(apps, "мало", (a) => a.name.ru)).toHaveLength(1);
    expect(filterApplications(apps, "REJECTED", (a) => a.name.ru)).toHaveLength(1);
    expect(VENUE_MODERATION_ACTIONS.has("APPLICATION_APPROVED")).toBe(true);
  });

  it("builds platform audit before→after rows and filters the feed", () => {
    expect(auditFieldChanges({ role: "guest" }, { role: "admin" })).toEqual([
      { field: "role", before: "guest", after: "admin" },
    ]);
    const rows: PlatformAuditEntry[] = [
      {
        id: "1",
        actor_user_id: "a1",
        actor_role: "admin",
        actor_name: "Ana",
        action: "user.role_changed",
        target_type: "user",
        target_id: "u1",
        before: { role: "guest" },
        after: { role: "staff" },
        created_at: "2026-12-01T00:00:00Z",
      },
      {
        id: "2",
        actor_user_id: "a1",
        actor_role: "admin",
        actor_name: "Ana",
        action: "admin.login",
        target_type: "user",
        before: null,
        after: { method: "password" },
        created_at: "2026-12-02T00:00:00Z",
      },
    ];
    expect(filterPlatformAudit(rows, "роль", { "user.role_changed": "Сменена роль пользователя" })).toHaveLength(1);
    expect(filterPlatformAudit(rows, "Ana", {})).toHaveLength(2);
  });

  it("reads overview period figures and trend arrows", () => {
    const overview: AdminOverview = {
      users_total: 10,
      guests_total: 5,
      owners_total: 2,
      staff_total: 3,
      venues_published: 1,
      applications_pending: 2,
      reservations_active: 1,
      reservations_total: 4,
      orders_total: 3,
      orders_paid: 2,
      revenue_paid_mdl: 100,
      waiter_calls_pending: 0,
      change_requests_open: 0,
      reservations_by_status: {},
      orders_by_status: {},
      figures: {
        revenue_paid_mdl: 50,
        orders_paid: 1,
        reservations: 8,
        reservations_cancelled: 1,
        orders: 4,
        applications_submitted: 2,
        venues_published: 1,
        new_users: 3,
      },
      trends: {
        revenue_paid_mdl: { value: 50, previous: 25, delta: 25, delta_pct: 100 },
        new_users: { value: 3, previous: 0, delta: 3, delta_pct: null },
      },
    };
    expect(overviewStat(overview, "revenue_paid_mdl", 100).value).toBe(50);
    expect(trendArrow(overview.trends?.revenue_paid_mdl)).toBe("↑");
    expect(trendTone(overview.trends?.revenue_paid_mdl)).toBe("up");
    expect(trendTone(overview.trends?.new_users)).toBe("up");
  });
});
