import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rememberFloorLayout } from "./floor-layout-cache";
import { readFloorLayout, serverHasNoLayout } from "./floor-layout-store";
import { rememberRoleStaffing, readStaffing } from "./staffing-store";

/** Minimal browser: localStorage and window events. */
function fakeWindow() {
  const store = new Map<string, string>();
  const target = new EventTarget();
  return Object.assign(target, {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  });
}

beforeEach(() => {
  vi.stubGlobal("window", fakeWindow());
  vi.stubGlobal("CustomEvent", class extends Event {
    detail: unknown;
    constructor(type: string, init?: { detail?: unknown }) {
      super(type);
      this.detail = init?.detail;
    }
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("floor layout from the server (№28)", () => {
  it("prefers the server's layout over the browser's old copy", () => {
    const local = { v: 1, zones: { hall: { bar: null, kitchen: null, entrance: { side: "left", at: 0.5 } } } };
    window.localStorage.setItem("seatiko:floor-layout:v1", JSON.stringify(local));
    expect(readFloorLayout("v1").zones.hall.entrance.side).toBe("left");
    expect(serverHasNoLayout("v1")).toBe(false);

    rememberFloorLayout(["v1"], null);
    expect(serverHasNoLayout("v1")).toBe(true);
    expect(readFloorLayout("v1").zones.hall.entrance.side).toBe("left");

    rememberFloorLayout(["v1"], { v: 1, zones: { hall: { bar: null, kitchen: null, entrance: { side: "top", at: 0.25 } } }, rot: { "3": 90 } });
    const layout = readFloorLayout("v1");
    expect(layout.zones.hall.entrance.side).toBe("top");
    expect(layout.rotated).toEqual([3]);
  });
});

describe("minimum staffing from the roles (№31)", () => {
  it("uses the rules the roles came with, not the browser's", () => {
    window.localStorage.setItem("seatiko:staffing:v2", JSON.stringify({ waiter: [{ id: "a", days: [1], min: 1 }] }));
    expect(readStaffing("v2")).toEqual({ waiter: [{ id: "a", days: [1], min: 1 }] });
    rememberRoleStaffing("v2", [
      { key: "waiter", min_staffing: [{ id: "b", days: [5, 6], min: 3, from: "18:00", to: "23:00" }] },
      { key: "cook", min_staffing: [] },
    ]);
    expect(readStaffing("v2")).toEqual({ waiter: [{ id: "b", days: [5, 6], min: 3, from: "18:00", to: "23:00" }] });
  });
});
