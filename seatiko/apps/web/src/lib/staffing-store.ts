/**
 * Minimum staffing per role (BACKEND_TASKS №31). The API keeps it with the role (`min_staffing`);
 * the cabinet remembers what it loaded here, per venue: { [roleKey]: StaffingRule[] }. Rules this
 * browser saved before (localStorage) are still read until the cabinet moves them to the server.
 */
import { ALL_WEEKDAYS, parseTime, STAFFING_MAX, type StaffingByRole, type StaffingRule } from "@/lib/shift-schedule";

const PREFIX = "seatiko:staffing:";
export const STAFFING_EVENT = "seatiko:staffing-change";
/** A role keeps at most this many rules. */
export const MAX_RULES_PER_ROLE = 6;

const time = (v: unknown) => (typeof v === "string" && parseTime(v) !== null ? v : undefined);

/** Drops anything malformed so a broken or old value never breaks the planner. */
export function sanitizeRules(raw: unknown): StaffingRule[] {
  if (!Array.isArray(raw)) return [];
  const out: StaffingRule[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const days = Array.isArray(r.days)
      ? [...new Set(r.days.filter((d): d is number => Number.isInteger(d) && (d as number) >= 1 && (d as number) <= 7))].sort()
      : [];
    const min = Number.isInteger(r.min) ? Math.min(STAFFING_MAX, Math.max(0, r.min as number)) : 0;
    if (!days.length || min < 1) continue;
    const from = time(r.from);
    const to = time(r.to);
    const window = from && to && from !== to ? { from, to } : {};
    out.push({ id: typeof r.id === "string" && r.id ? r.id : newRuleId(), days, min, ...window });
    if (out.length >= MAX_RULES_PER_ROLE) break;
  }
  return out;
}

export function sanitizeStaffing(raw: unknown): StaffingByRole {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: StaffingByRole = {};
  for (const [key, rules] of Object.entries(raw as Record<string, unknown>)) {
    const clean = sanitizeRules(rules);
    if (clean.length) out[key] = clean;
  }
  return out;
}

const fromServer = new Map<string, StaffingByRole>();

/** Remembers the rules of the venue's roles as the API sent them and tells the planner. */
export function rememberRoleStaffing(venueId: string, roles: Array<{ key: string; min_staffing?: unknown }>) {
  if (!venueId || typeof window === "undefined") return;
  const next: StaffingByRole = {};
  for (const role of roles) {
    const clean = sanitizeRules(role.min_staffing);
    if (clean.length) next[role.key] = clean;
  }
  if (JSON.stringify(fromServer.get(venueId)) === JSON.stringify(next)) return;
  fromServer.set(venueId, next);
  window.dispatchEvent(new CustomEvent(STAFFING_EVENT, { detail: { venueId } }));
}

/** The venue's rules: the server's once loaded, else what this browser saved before. */
export function readStaffing(venueId: string): StaffingByRole {
  return fromServer.get(venueId) ?? readLocalStaffing(venueId);
}

/** Rules this browser saved before the server kept them. */
export function readLocalStaffing(venueId: string): StaffingByRole {
  if (!venueId || typeof window === "undefined") return {};
  try {
    return sanitizeStaffing(JSON.parse(window.localStorage.getItem(PREFIX + venueId) || "{}"));
  } catch {
    return {};
  }
}

/** Forgets the browser's copy once the server has the rules. */
export function dropLocalStaffing(venueId: string) {
  if (!venueId || typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(PREFIX + venueId);
  } catch {
    // Storage unavailable: nothing to drop.
  }
}

let counter = 0;
export function newRuleId(): string {
  counter += 1;
  return `r${Date.now().toString(36)}${counter.toString(36)}`;
}

export const defaultRule = (): StaffingRule => ({ id: newRuleId(), days: [...ALL_WEEKDAYS], min: 1 });
