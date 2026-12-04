import { describe, expect, it } from "vitest";
import { createSseParser, type AppNotification } from "./api";
import { mergeNotification, notificationHref, notificationTextKey } from "./notifications";

describe("createSseParser", () => {
  it("parses events split across chunks and skips pings", () => {
    const events: [string, string][] = [];
    const feed = createSseParser((event, data) => events.push([event, data]));
    feed('event: ready\ndata: {"unread":2}\n\n: ping\n\nid: 1\nevent: notifi');
    feed('cation\ndata: {"id":"1"}\n\n');
    expect(events).toEqual([
      ["ready", '{"unread":2}'],
      ["notification", '{"id":"1"}'],
    ]);
  });

  it("handles CRLF and multi-line data", () => {
    const events: string[] = [];
    const feed = createSseParser((_, data) => events.push(data));
    feed("data: a\r\ndata: b\r\n\r\n");
    expect(events).toEqual(["a\nb"]);
  });
});

describe("notifications", () => {
  const n = (id: string, kind = "PREORDER_CREATED") => ({ id, kind, user_id: "u", created_at: "" }) as AppNotification;

  it("maps kinds to texts with a fallback", () => {
    expect(notificationTextKey({ kind: "PREORDER_PREPARING" })).toBe("notify.preorder_preparing");
    expect(notificationTextKey({ kind: "SOMETHING_NEW" })).toBe("notify.generic");
  });

  it("links staff to the panel and guests to the account", () => {
    expect(notificationHref({ kind: "PREORDER_CREATED" }, "staff")).toBe("/staff");
    expect(notificationHref({ kind: "PREORDER_CREATED" }, "restaurant")).toBe("/cabinet");
    expect(notificationHref({ kind: "ADULT_GRANTED" }, "guest")).toBe("/account");
  });

  it("sends venue offers to the account, answers to the previous owner's cabinet (№21)", () => {
    for (const role of ["guest", "staff", "restaurant", "admin"]) {
      expect(notificationHref({ kind: "OWNERSHIP_TRANSFER_OFFERED" }, role)).toBe("/account#ownership");
    }
    expect(notificationHref({ kind: "OWNERSHIP_TRANSFER_ACCEPTED" }, "restaurant")).toBe("/cabinet");
    expect(notificationHref({ kind: "OWNERSHIP_TRANSFER_ACCEPTED" }, "staff")).toBe("/staff");
    expect(notificationHref({ kind: "OWNERSHIP_TRANSFER_DECLINED" }, "guest")).toBe("/account");
    expect(notificationTextKey({ kind: "OWNERSHIP_TRANSFER_OFFERED" })).toBe("notify.ownership_offered");
  });

  it("puts live notifications on top without duplicates", () => {
    const list = [n("2"), n("1")];
    expect(mergeNotification(list, n("3")).map((x) => x.id)).toEqual(["3", "2", "1"]);
    expect(mergeNotification(list, n("1")).map((x) => x.id)).toEqual(["1", "2"]);
    expect(mergeNotification(list, n("3"), 2).map((x) => x.id)).toEqual(["3", "2"]);
  });
  it("sends owners to the cabinet for moderation outcomes (№76)", () => {
    expect(notificationHref({ kind: "APPLICATION_REJECTED" }, "restaurant")).toBe("/cabinet");
    expect(notificationHref({ kind: "VENUE_SUSPENDED" }, "guest")).toBe("/cabinet");
    expect(notificationHref({ kind: "APPLICATION_PUBLISHED" }, "admin")).toBe("/admin");
    expect(notificationTextKey({ kind: "BOOKING_PAUSED_BY_ADMIN" })).toBe("notify.booking_paused_by_admin");
  });

  it("sends a team invitation to the join page and its answers to who manages the team (№15)", () => {
    for (const role of ["guest", "staff", "restaurant"]) expect(notificationHref({ kind: "STAFF_INVITED" }, role)).toBe("/staff/join");
    expect(notificationHref({ kind: "STAFF_JOIN_APPROVED" }, "guest")).toBe("/staff");
    expect(notificationHref({ kind: "STAFF_INVITE_DECLINED" }, "restaurant")).toBe("/cabinet");
    expect(notificationHref({ kind: "STAFF_JOIN_REQUESTED" }, "restaurant")).toBe("/cabinet");
    expect(notificationHref({ kind: "STAFF_INVITE_ACCEPTED" }, "staff")).toBe("/staff");
    expect(notificationTextKey({ kind: "STAFF_INVITE_DECLINED" })).toBe("notify.staff_invite_declined");
  });
});
