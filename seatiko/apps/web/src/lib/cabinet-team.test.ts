import { describe, expect, it } from "vitest";
import type { StaffMember, VenueRole, WorkShift } from "./api";
import {
  defaultInviteRole,
  fillTemplate,
  filterTeam,
  findMemberByEmail,
  inviteExpired,
  inviteProblem,
  isJoining,
  isValidEmail,
  memberInitials,
  memberName,
  memberStatus,
  removeMember,
  shiftsToday,
  sortTeam,
  teamCounts,
  upcomingShiftsOf,
  type TeamApi,
} from "./cabinet-team";

function member(id: string, extra: Partial<StaffMember> = {}): StaffMember {
  return {
    id,
    venue_id: "venue-1",
    email: `${id}@seatiko.local`,
    role: "waiter",
    status: "ACTIVE",
    on_shift: false,
    created_at: "2026-11-20T10:00:00Z",
    ...extra,
  };
}

function role(key: string, extra: Partial<VenueRole> = {}): VenueRole {
  return {
    id: `role-${key}`,
    venue_id: "venue-1",
    key,
    name: "",
    color: "#3b82f6",
    in_schedule: true,
    position: 0,
    is_system: true,
    permissions: [],
    created_at: "2026-11-01T00:00:00Z",
    ...extra,
  };
}

function shift(id: string, staffId: string, date: string, start: string, end: string, extra: Partial<WorkShift> = {}): WorkShift {
  return {
    id,
    venue_id: "venue-1",
    staff_id: staffId,
    staff_name: staffId,
    role: "waiter",
    date,
    start_time: start,
    end_time: end,
    status: "CONFIRMED",
    created_at: "2026-11-20T10:00:00Z",
    updated_at: "2026-11-20T10:00:00Z",
    ...extra,
  };
}

describe("memberName / memberInitials", () => {
  it("uses the name, else the part of the email before @", () => {
    expect(memberName(member("a", { name: "  Marco Bellini " }))).toBe("Marco Bellini");
    expect(memberName(member("victor.panaite"))).toBe("victor.panaite");
  });

  it("takes the first letters of the first and the last word", () => {
    expect(memberInitials(member("a", { name: "Marco Bellini" }))).toBe("MB");
    expect(memberInitials(member("a", { name: "Андрей Попа" }))).toBe("АП");
    expect(memberInitials(member("a", { name: "Ana Maria Popescu" }))).toBe("AP");
  });

  it("uses two letters of a single word and splits email names on dots", () => {
    expect(memberInitials(member("a", { name: "Анна" }))).toBe("АН");
    expect(memberInitials(member("alex.rusu"))).toBe("AR");
    expect(memberInitials(member("x", { name: "", email: "@" }))).toBe("?");
  });
});

describe("isValidEmail / inviteProblem", () => {
  it("accepts ordinary addresses and rejects broken ones", () => {
    expect(isValidEmail("ion.popescu@gmail.com")).toBe(true);
    expect(isValidEmail(" Ion@Mail.md ")).toBe(true);
    expect(isValidEmail("ion@")).toBe(false);
    expect(isValidEmail("ion@mail")).toBe(false);
    expect(isValidEmail("ion mail@x.md")).toBe(false);
    expect(isValidEmail("")).toBe(false);
  });

  it("finds a teammate with the same email, ignoring case and spaces", () => {
    const staff = [member("a", { email: "Ion@Mail.md" })];
    expect(findMemberByEmail(staff, " ion@mail.md ")?.id).toBe("a");
    expect(findMemberByEmail(staff, "ana@mail.md")).toBeUndefined();
  });

  it("names the problem of an invite before it is sent", () => {
    const staff = [member("a", { email: "ion@mail.md" })];
    expect(inviteProblem("", staff)).toBe("empty");
    expect(inviteProblem("ion@", staff)).toBe("invalid");
    expect(inviteProblem("ION@mail.md", staff)).toBe("duplicate");
    expect(inviteProblem("ana@mail.md", staff)).toBeNull();
  });

  it("sends a declined address to «invite again» in its row instead of a second copy", () => {
    const staff = [member("a", { email: "ion@mail.md", status: "DECLINED" })];
    expect(inviteProblem("ion@mail.md", staff)).toBe("declined");
  });
});

describe("memberStatus / teamCounts", () => {
  it("tells invited, declined, pending, on shift and active people apart", () => {
    expect(memberStatus(member("a", { status: "INVITED", on_shift: true }))).toBe("invited");
    expect(memberStatus(member("a", { status: "DECLINED" }))).toBe("declined");
    expect(memberStatus(member("a", { status: "PENDING_APPROVAL" }))).toBe("pending");
    expect(memberStatus(member("a", { on_shift: true }))).toBe("on_shift");
    expect(memberStatus(member("a"))).toBe("active");
    expect(memberStatus(member("a", { status: "REVOKED" }))).toBe("revoked");
    expect(["invited", "declined", "pending"].every((s) => isJoining(s as never))).toBe(true);
    expect(isJoining("active") || isJoining("revoked")).toBe(false);
  });

  it("counts the team by status: invitations (open or declined) and requests apart", () => {
    const staff = [
      member("a", { on_shift: true }),
      member("b"),
      member("c", { status: "INVITED" }),
      member("d", { on_shift: true }),
      member("e", { status: "DECLINED" }),
      member("f", { status: "PENDING_APPROVAL" }),
    ];
    expect(teamCounts(staff)).toEqual({ all: 6, onShift: 2, invited: 2, pending: 1 });
  });

  it("knows when an invitation link has run out", () => {
    const now = Date.parse("2026-12-08T10:00:00Z");
    expect(inviteExpired(member("a", { status: "INVITED", invite_expires_at: "2026-12-08T10:00:00Z" }), now)).toBe(true);
    expect(inviteExpired(member("a", { status: "INVITED", invite_expires_at: "2026-12-08T10:00:01Z" }), now)).toBe(false);
    expect(inviteExpired(member("a", { status: "DECLINED", invite_expires_at: "2026-12-01T10:00:00Z" }), now)).toBe(false);
    expect(inviteExpired(member("a", { status: "INVITED" }), now)).toBe(false);
  });
});

describe("filterTeam", () => {
  const staff = [
    member("a", { name: "Ioana Ciobanu", email: "ionela@seatiko.md", role: "waiter", on_shift: true }),
    member("b", { name: "Андрей Попа", email: "andrei@seatiko.md", role: "cook" }),
    member("c", { name: "Ștefan Rusu", email: "stefan@seatiko.md", role: "waiter", status: "INVITED" }),
    member("d", { name: "Vasile", email: "vasile@seatiko.md", role: "cook", status: "DECLINED" }),
    member("e", { name: "Mihai", email: "mihai@seatiko.md", role: "waiter", status: "PENDING_APPROVAL" }),
  ];

  it("matches every word in the name or email, without case or diacritics", () => {
    expect(filterTeam(staff, { query: "stefan", role: "all", status: "all" }).map((m) => m.id)).toEqual(["c"]);
    expect(filterTeam(staff, { query: "андрей попа", role: "all", status: "all" }).map((m) => m.id)).toEqual(["b"]);
    expect(filterTeam(staff, { query: "SEATIKO.md", role: "all", status: "all" })).toHaveLength(5);
    expect(filterTeam(staff, { query: "ioana rusu", role: "all", status: "all" })).toHaveLength(0);
  });

  it("filters by role and status together", () => {
    expect(filterTeam(staff, { query: "", role: "waiter", status: "all" }).map((m) => m.id)).toEqual(["a", "c", "e"]);
    expect(filterTeam(staff, { query: "", role: "waiter", status: "invited" }).map((m) => m.id)).toEqual(["c"]);
    expect(filterTeam(staff, { query: "", role: "all", status: "invited" }).map((m) => m.id)).toEqual(["c", "d"]);
    expect(filterTeam(staff, { query: "", role: "all", status: "pending" }).map((m) => m.id)).toEqual(["e"]);
    expect(filterTeam(staff, { query: "", role: "all", status: "on_shift" }).map((m) => m.id)).toEqual(["a"]);
  });
});

describe("defaultInviteRole", () => {
  it("prefers the waiter role, then the first role in the schedule, then any role", () => {
    expect(defaultInviteRole([role("pizzaiolo"), role("waiter", { position: 5 })])).toBe("waiter");
    expect(
      defaultInviteRole([role("manager", { in_schedule: false, position: 0 }), role("cook", { position: 1 })]),
    ).toBe("cook");
    expect(defaultInviteRole([role("manager", { in_schedule: false })])).toBe("manager");
    expect(defaultInviteRole([])).toBe("");
  });
});

describe("sortTeam", () => {
  it("orders by the venue's role order, then by name, unknown roles last (like the API)", () => {
    const roles = [role("cook", { position: 1 }), role("waiter", { position: 0 })];
    const staff = [
      member("1", { name: "Zoe", role: "cook" }),
      member("2", { name: "Ana", role: "hookah" }),
      member("3", { name: "Boris", role: "waiter" }),
      member("4", { name: "Alex", role: "waiter" }),
      member("5", { name: "Ana", role: "cook" }),
    ];
    expect(sortTeam(staff, roles).map((m) => m.id)).toEqual(["4", "3", "5", "1", "2"]);
  });
});

describe("fillTemplate", () => {
  it("puts values into {placeholders} and leaves unknown ones empty", () => {
    expect(fillTemplate("{name}: {count} смен", { name: "Ion", count: 3 })).toBe("Ion: 3 смен");
    expect(fillTemplate("{missing}!", {})).toBe("!");
  });
});

describe("shiftsToday / upcomingShiftsOf", () => {
  const shifts = [
    shift("s1", "a", "2026-11-26", "18:00", "23:00"),
    shift("s2", "a", "2026-11-26", "10:00", "14:00"),
    shift("s3", "a", "2026-11-26", "09:00", "10:00", { status: "DECLINED" }),
    shift("s4", "b", "2026-11-26", "10:00", "22:00"),
    shift("s5", "a", "2026-11-27", "10:00", "22:00"),
    shift("s6", "a", "2026-11-25", "10:00", "22:00"),
  ];

  it("lists the member's shifts of the day in time order, without declined ones", () => {
    expect(shiftsToday(shifts, "a", "2026-11-26").map((s) => s.id)).toEqual(["s2", "s1"]);
    expect(shiftsToday(shifts, "c", "2026-11-26")).toEqual([]);
  });

  it("counts shifts still ahead: later days and today's shifts that have not started", () => {
    // 12:00 venue time: s2 (10:00) and s3 (09:00) already started, s1 and s5 are ahead.
    expect(upcomingShiftsOf(shifts, "a", "2026-11-26", 12 * 60).map((s) => s.id)).toEqual(["s1", "s5"]);
  });
});

/** A fake API that records calls, for the removal flow. */
function fakeApi(opts: { failDelete?: string[]; failRemove?: string[] } = {}) {
  const calls: string[] = [];
  const api: TeamApi = {
    remove: async (id) => {
      calls.push(`remove ${id}`);
      if (opts.failRemove?.includes(id)) throw new Error("remove failed");
    },
    deleteShift: async (shiftId) => {
      calls.push(`delete ${shiftId}`);
      if (opts.failDelete?.includes(shiftId)) throw new Error("gone");
    },
  };
  return { api, calls };
}

describe("removeMember", () => {
  it("removes the member first, then the chosen shifts, and counts failures", async () => {
    const { api, calls } = fakeApi({ failDelete: ["s2"] });
    const result = await removeMember(api, member("a"), ["s1", "s2"]);
    expect(result).toEqual({ deletedShifts: 1, failedShifts: 1 });
    expect(calls).toEqual(["remove a", "delete s1", "delete s2"]);
  });

  it("keeps the shifts when the member could not be removed", async () => {
    const { api, calls } = fakeApi({ failRemove: ["a"] });
    await expect(removeMember(api, member("a"), ["s1"])).rejects.toThrow("remove failed");
    expect(calls).toEqual(["remove a"]);
  });
});
