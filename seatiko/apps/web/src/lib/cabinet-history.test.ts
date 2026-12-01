import { describe, expect, it } from "vitest";
import type { ProfileChangeRequest, VenueActivity } from "@/lib/api";
import {
  actionMeta,
  actorOf,
  clip,
  countBy,
  DEFAULT_HISTORY_FILTERS,
  filterEntries,
  filtersActive,
  formatChangeValue,
  groupEntriesByDay,
  KNOWN_ACTIONS,
  linkChangeRequests,
  normalizeFields,
  patchRows,
  periodFirstDay,
  sortEntries,
  toCsv,
  toHistoryEntry,
  type ChangeValueCopy,
  type HistoryEntry,
} from "@/lib/cabinet-history";

const OWNER = "user-owner";

/** A profile-journal row as GET /restaurant/activity sends it (application id as the target). */
type RawInput = Partial<Omit<VenueActivity, "actor">> & {
  id: string;
  action: string;
  created_at: string;
  actor_role?: string;
  actor_user_id?: string;
  actor_name?: string;
  changed_fields?: string[];
};

function raw({ actor_role = "owner", actor_user_id = OWNER, actor_name = "", changed_fields = [], ...partial }: RawInput): VenueActivity {
  return {
    venue_id: "venue-1",
    actor: { role: actor_role, user_id: actor_user_id, name: actor_name },
    target_type: "profile",
    target_id: "app-1",
    target_label: "Олива",
    changes: changed_fields.map((field) => ({ field, before: null, after: null })),
    source: "profile",
    ...partial,
  };
}

function entry(partial: RawInput): HistoryEntry {
  const value = toHistoryEntry(raw(partial), OWNER, "app-1");
  if (!value) throw new Error("bad entry");
  return value;
}

function request(partial: Partial<ProfileChangeRequest> & { id: string; created_at: string }): ProfileChangeRequest {
  return { application_id: "app-1", owner_user_id: OWNER, status: "PENDING", patch: {}, ...partial };
}

describe("actions", () => {
  it("knows every action the API writes and gives each a category and a link", () => {
    for (const action of KNOWN_ACTIONS) {
      const meta = actionMeta(action);
      expect(meta.category).not.toBe("other");
      expect(meta.target).not.toBeNull();
    }
  });

  it("puts unknown actions under «other» without a link", () => {
    expect(actionMeta("MENU_IMPORTED")).toEqual({ category: "other", tone: "muted", target: null });
    expect(entry({ id: "x", action: "MENU_IMPORTED", created_at: "2026-11-26T10:00:00Z" }).known).toBe(false);
  });

  it("sends venue actions to their cabinet sections", () => {
    expect(actionMeta("RESERVATION_NO_SHOW")).toEqual({ category: "bookings", tone: "danger", target: "reservations" });
    expect(actionMeta("MENU_ITEM_STOPPED").target).toBe("menu");
    expect(actionMeta("SHIFTS_COPIED").target).toBe("shifts");
    expect(actionMeta("ROLE_UPDATED").category).toBe("team");
    expect(actionMeta("RULES_UPDATED").target).toBe("rules");
    expect(actionMeta("QR_REISSUED").category).toBe("floor");
  });
});

describe("actorOf", () => {
  it("tells the owner, staff, guests, Seatiko moderators and the system apart", () => {
    expect(actorOf({ role: "owner", user_id: OWNER }, OWNER)).toBe("owner");
    expect(actorOf({ role: "admin", user_id: "user-admin" }, OWNER)).toBe("seatiko");
    expect(actorOf({ role: "system", user_id: "twenty-crm" }, OWNER)).toBe("system");
    expect(actorOf({ role: "owner", user_id: "" }, OWNER)).toBe("system");
    expect(actorOf({ role: "staff", user_id: "user-manager" }, OWNER)).toBe("staff");
    expect(actorOf({ role: "guest", user_id: "user-guest" }, OWNER)).toBe("guest");
  });
});

describe("toHistoryEntry", () => {
  it("reads profile entries as field names and venue entries as changes with a target", () => {
    const profile = entry({ id: "a", action: "PROFILE_UPDATED", created_at: "2026-11-26T10:00:00Z", changed_fields: ["phone", "latitude"] });
    expect(profile).toMatchObject({ appId: "app-1", fields: ["location", "phone"], changes: [], targetLabel: "" });

    const venue = toHistoryEntry(
      raw({
        id: "b",
        action: "RESERVATION_CANCELLED",
        created_at: "2026-11-26T10:00:00Z",
        source: "venue",
        target_type: "reservation",
        target_id: "res-1",
        target_label: "30.11 19:00 · 4 · №5",
        actor_role: "staff",
        actor_user_id: "user-host",
        actor_name: "Анна Коваленко",
        changes: [{ field: "status", before: "CONFIRMED", after: "CANCELLED" }],
        note: "Закрыто на банкет",
      }),
      OWNER,
      "app-1",
    );
    expect(venue).toMatchObject({
      category: "bookings",
      target: "reservations",
      actor: "staff",
      actorName: "Анна Коваленко",
      targetLabel: "30.11 19:00 · 4 · №5",
      fields: [],
      changes: [{ field: "status", before: "CONFIRMED", after: "CANCELLED" }],
      note: "Закрыто на банкет",
    });
  });

  it("drops the redundant «photos» field of photo actions", () => {
    expect(entry({ id: "a", action: "PHOTO_ADDED", created_at: "2026-11-26T10:00:00Z", changed_fields: ["photos"] }).fields).toEqual([]);
  });

  it("keeps profile values and the photo since №34", () => {
    const updated = toHistoryEntry(
      raw({ id: "p", action: "PROFILE_UPDATED", created_at: "2026-11-26T10:00:00Z", changes: [{ field: "phone", before: "+373 1", after: "+373 2" }] }),
      OWNER,
      "app-1",
    );
    expect(updated).toMatchObject({ fields: ["phone"], changes: [{ field: "phone", before: "+373 1", after: "+373 2" }], source: "profile" });
    const added = entry({ id: "ph", action: "PHOTO_ADDED", created_at: "2026-11-26T10:00:00Z", changes: [{ field: "photos", before: null, after: "https://cdn/x.jpg" }] });
    expect(added).toMatchObject({ photos: [{ url: "https://cdn/x.jpg", removed: false }], changes: [], fields: [] });
    const removed = entry({ id: "pr", action: "PHOTO_REMOVED", created_at: "2026-11-26T10:00:00Z", changes: [{ field: "photos", before: "https://cdn/y.jpg", after: null }] });
    expect(removed.photos).toEqual([{ url: "https://cdn/y.jpg", removed: true }]);
    // An approved request mixes fields and photos (№49): photos become thumbnails, fields stay rows.
    const approved = entry({
      id: "pa",
      action: "PROFILE_CHANGE_APPROVED",
      created_at: "2026-11-26T10:00:00Z",
      changes: [
        { field: "phone", before: "1", after: "2" },
        { field: "photos", before: "https://cdn/old.jpg", after: null },
        { field: "photos", before: null, after: "https://cdn/new.jpg" },
      ],
    });
    expect(approved.changes).toEqual([{ field: "phone", before: "1", after: "2" }]);
    expect(approved.photos).toEqual([
      { url: "https://cdn/old.jpg", removed: true },
      { url: "https://cdn/new.jpg", removed: false },
    ]);
    expect(approved.fields).toEqual(["phone"]);
  });

  it("skips rows with a broken date", () => {
    expect(toHistoryEntry(raw({ id: "a", action: "PHOTO_ADDED", created_at: "nope" }), OWNER, "app-1")).toBeNull();
  });

  it("trims the note", () => {
    expect(entry({ id: "a", action: "APPLICATION_REJECTED", created_at: "2026-11-26T10:00:00Z", note: "  Нужно фото  " }).note).toBe("Нужно фото");
  });
});

describe("normalizeFields", () => {
  it("merges journal and patch names, joins the map point and keeps display order", () => {
    expect(normalizeFields(["phone", "latitude", "longitude", "name", "hours_text", "city"])).toEqual([
      "name",
      "city",
      "location",
      "phone",
      "hours",
    ]);
  });

  it("keeps unknown keys at the end once", () => {
    expect(normalizeFields(["menu", "phone", "menu"])).toEqual(["phone", "menu"]);
    expect(normalizeFields(null)).toEqual([]);
  });
});

describe("sortEntries", () => {
  it("puts the newest first and keeps ties stable", () => {
    const list = [
      { id: "a", at: 1 },
      { id: "c", at: 2 },
      { id: "b", at: 2 },
    ];
    expect(sortEntries(list).map((e) => e.id)).toEqual(["c", "b", "a"]);
    expect(sortEntries([...list].reverse()).map((e) => e.id)).toEqual(["c", "b", "a"]);
  });
});

describe("linkChangeRequests", () => {
  it("pairs a request entry with the request written in the same transaction", () => {
    const e = entry({ id: "e1", action: "PROFILE_CHANGE_REQUESTED", created_at: "2026-11-24T23:30:00.120Z" });
    const r = request({ id: "r1", created_at: "2026-11-24T23:30:00.100Z" });
    const far = request({ id: "r0", created_at: "2026-11-20T10:00:00Z" });
    expect(linkChangeRequests([e], [far, r]).get("e1")?.id).toBe("r1");
  });

  it("does not pair requests of another venue", () => {
    const e = entry({ id: "e1", action: "PROFILE_CHANGE_REQUESTED", created_at: "2026-11-24T23:30:00Z" });
    const r = request({ id: "r1", application_id: "app-2", created_at: "2026-11-24T23:30:00Z" });
    expect(linkChangeRequests([e], [r]).size).toBe(0);
  });

  it("pairs a review with the only request that has its outcome", () => {
    const asked = entry({ id: "e1", action: "PROFILE_CHANGE_REQUESTED", created_at: "2026-11-24T10:00:00Z" });
    const approved = entry({ id: "e2", action: "PROFILE_CHANGE_APPROVED", created_at: "2026-11-25T10:00:00Z", actor_role: "admin" });
    const rejected = entry({
      id: "e3",
      action: "PROFILE_CHANGE_REJECTED",
      created_at: "2026-11-26T10:00:00Z",
      actor_role: "admin",
      note: "Адрес не совпадает",
    });
    const r1 = request({ id: "r1", status: "APPROVED", created_at: "2026-11-24T10:00:00Z" });
    const r2 = request({ id: "r2", status: "REJECTED", note: "Адрес не совпадает", created_at: "2026-11-25T15:00:00Z" });
    const links = linkChangeRequests([rejected, approved, asked], [r1, r2]);
    expect(links.get("e1")?.id).toBe("r1");
    expect(links.get("e2")?.id).toBe("r1");
    expect(links.get("e3")?.id).toBe("r2");
  });

  it("leaves a review unpaired when two requests fit", () => {
    const approved = entry({ id: "e2", action: "PROFILE_CHANGE_APPROVED", created_at: "2026-11-25T10:00:00Z", actor_role: "admin" });
    const r1 = request({ id: "r1", status: "APPROVED", created_at: "2026-11-24T10:00:00Z" });
    const r2 = request({ id: "r2", status: "APPROVED", created_at: "2026-11-24T11:00:00Z" });
    expect(linkChangeRequests([approved], [r1, r2]).has("e2")).toBe(false);
  });

  it("does not pair a review with a request made after it", () => {
    const approved = entry({ id: "e2", action: "PROFILE_CHANGE_APPROVED", created_at: "2026-11-25T10:00:00Z", actor_role: "admin" });
    const later = request({ id: "r1", status: "APPROVED", created_at: "2026-11-26T10:00:00Z" });
    expect(linkChangeRequests([approved], [later]).size).toBe(0);
  });

  it("uses the request id an entry names, whatever the timing (№34)", () => {
    const asked = entry({ id: "e1", action: "PROFILE_CHANGE_REQUESTED", created_at: "2026-11-24T10:00:00Z", change_request_id: "r2" });
    const approved = entry({ id: "e2", action: "PROFILE_CHANGE_APPROVED", created_at: "2026-11-25T10:00:00Z", actor_role: "admin", change_request_id: "r2" });
    // Two approved requests would leave an older entry unpaired; the id settles it.
    const r1 = request({ id: "r1", status: "APPROVED", created_at: "2026-11-24T10:00:00Z" });
    const r2 = request({ id: "r2", status: "APPROVED", created_at: "2026-11-24T10:00:30Z" });
    const links = linkChangeRequests([asked, approved], [r1, r2]);
    expect(links.get("e1")?.id).toBe("r2");
    expect(links.get("e2")?.id).toBe("r2");
  });

  it("checks the rejection note", () => {
    const rejected = entry({ id: "e3", action: "PROFILE_CHANGE_REJECTED", created_at: "2026-11-26T10:00:00Z", note: "Другое" });
    const r = request({ id: "r2", status: "REJECTED", note: "Адрес не совпадает", created_at: "2026-11-25T15:00:00Z" });
    expect(linkChangeRequests([rejected], [r]).size).toBe(0);
  });
});

describe("patchRows", () => {
  it("lists requested values in display order with one map point row", () => {
    expect(
      patchRows({ phone: "+37322777888", lng: 28.83, hours_text: "09–23", lat: 47.03, name: { ru: "Олива", ro: "Oliva", en: "Oliva" } }),
    ).toEqual([
      { field: "name", value: { ru: "Олива", ro: "Oliva", en: "Oliva" } },
      { field: "location", value: { lat: 47.03, lng: 28.83 } },
      { field: "phone", value: "+37322777888" },
      { field: "hours", value: "09–23" },
    ]);
    expect(patchRows(null)).toEqual([]);
  });
});

describe("formatChangeValue", () => {
  const copy: ChangeValueCopy = {
    yes: "да",
    no: "нет",
    empty: "пусто",
    byDefault: "по умолчанию",
    minutes: "{n} мин",
    days: "{n} дн.",
    money: "{n} MDL",
    permissions: "прав: {n}",
    customRole: "своя роль",
    statuses: { CANCELLED: "отменена" },
    roles: { cook: "Повар" },
  };
  const f = (field: string, value: unknown) => formatChangeValue(field, value, copy, "ru");

  it("writes statuses, roles, money, minutes, days and yes/no in words", () => {
    expect(f("status", "CANCELLED")).toBe("отменена");
    expect(f("status", "WEIRD")).toBe("WEIRD");
    expect(f("role", "cook")).toBe("Повар");
    expect(f("role", "custom-0123456789ab")).toBe("своя роль");
    expect(f("price", 55)).toBe("55 MDL");
    expect(f("hold_minutes", 20)).toBe("20 мин");
    expect(f("max_late_arrival_min", 0)).toBe("0 мин");
    expect(f("booking_horizon_days", 7)).toBe("7 дн.");
    expect(f("stopped", true)).toBe("да");
    expect(f("permissions", ["floor.orders", "venue.menu_stop"])).toBe("прав: 2");
  });

  it("tells a reset booking rule from an empty value", () => {
    expect(f("max_late_arrival_min", null)).toBe("по умолчанию");
    expect(f("notes", null)).toBe("пусто");
  });

  it("shows booking times in the venue time zone", () => {
    expect(f("reserved_for", "2026-11-30T17:00:00.000Z")).toMatch(/19:00/);
  });
});

describe("clip", () => {
  it("cuts long texts on one line", () => {
    expect(clip("a\n b", 10)).toBe("a b");
    expect(clip("abcdefghijkl", 6)).toBe("abcde…");
  });
});

describe("filters", () => {
  // 26 Nov 2026, 12:00 in Chișinău (UTC+2).
  const now = Date.parse("2026-11-26T10:00:00Z");
  const list = [
    entry({ id: "today", action: "PHOTO_REMOVED", created_at: "2026-11-26T09:40:00Z" }),
    // 01:30 on 25 Nov in Chișinău, still 24 Nov in UTC.
    entry({ id: "late", action: "PROFILE_CHANGE_REQUESTED", created_at: "2026-11-24T23:30:00Z" }),
    entry({ id: "admin", action: "APPLICATION_APPROVED", created_at: "2026-11-20T09:00:00Z", actor_role: "admin" }),
    entry({ id: "old", action: "PROFILE_UPDATED", created_at: "2026-09-01T09:00:00Z", changed_fields: ["phone"] }),
  ];
  const text = (e: HistoryEntry) => `${e.action} ${e.fields.join(" ")}`;

  it("counts periods in venue days", () => {
    expect(periodFirstDay("all", now)).toBeNull();
    expect(periodFirstDay("today", now)).toBe("2026-11-26");
    expect(periodFirstDay("7d", now)).toBe("2026-11-20");
    expect(periodFirstDay("30d", now)).toBe("2026-10-28");
  });

  it("filters by period, category, who and words", () => {
    const ids = (f: Partial<typeof DEFAULT_HISTORY_FILTERS>) =>
      filterEntries(list, { ...DEFAULT_HISTORY_FILTERS, ...f }, now, text).map((e) => e.id);
    expect(ids({})).toEqual(["today", "late", "admin", "old"]);
    expect(ids({ period: "today" })).toEqual(["today"]);
    expect(ids({ period: "7d" })).toEqual(["today", "late", "admin"]);
    expect(ids({ category: "moderation" })).toEqual(["admin"]);
    expect(ids({ who: "seatiko" })).toEqual(["admin"]);
    expect(ids({ who: "owner", category: "photos" })).toEqual(["today"]);
    expect(ids({ query: "  PHONE  " })).toEqual(["old"]);
    expect(ids({ query: "profile phone" })).toEqual(["old"]);
    expect(ids({ query: "profile nothing" })).toEqual([]);
  });

  it("knows when any filter is on", () => {
    expect(filtersActive(DEFAULT_HISTORY_FILTERS)).toBe(false);
    expect(filtersActive({ ...DEFAULT_HISTORY_FILTERS, query: "  " })).toBe(false);
    expect(filtersActive({ ...DEFAULT_HISTORY_FILTERS, who: "owner" })).toBe(true);
  });

  it("groups by the venue calendar day", () => {
    const groups = groupEntriesByDay(sortEntries(list));
    expect(groups.map((g) => [g.day, g.entries.map((e) => e.id)])).toEqual([
      ["2026-11-26", ["today"]],
      ["2026-11-25", ["late"]],
      ["2026-11-20", ["admin"]],
      ["2026-09-01", ["old"]],
    ]);
  });

  it("counts by a key", () => {
    expect(countBy(list, (e) => e.category)).toEqual({ photos: 1, changes: 1, moderation: 1, profile: 1 });
  });
});

describe("toCsv", () => {
  it("quotes, escapes, defuses formulas and starts with a BOM", () => {
    const csv = toCsv([
      ["Дата", "Комментарий"],
      ["2026-11-26 12:00", 'Сказал "да", потом\nнет'],
      ["=SUM(A1)", "+373"],
    ]);
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toContain('"Сказал ""да"", потом\nнет"');
    expect(csv).toContain("'=SUM(A1),'+373");
    expect(csv.endsWith("\r\n")).toBe(true);
  });
});
