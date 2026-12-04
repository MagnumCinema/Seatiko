/** Venue no-show booking limit (BACKEND_TASKS №41). Mirrors the API defaults. */

export type NoShowLimitAction = "off" | "confirm" | "block";

export const DEFAULT_NO_SHOW_LIMIT = 3;
export const DEFAULT_NO_SHOW_LIMIT_ACTION: NoShowLimitAction = "confirm";
export const NO_SHOW_LIMIT_BOUNDS = { min: 1, max: 20 } as const;

export function resolveNoShowLimit(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 1 ? value : DEFAULT_NO_SHOW_LIMIT;
}

export function resolveNoShowLimitAction(value: string | null | undefined): NoShowLimitAction {
  return value === "off" || value === "confirm" || value === "block" ? value : DEFAULT_NO_SHOW_LIMIT_ACTION;
}

/** Effect for a guest with this many no-shows in 180 days at a venue. */
export function frequentNoShowEffect(
  venue: { no_show_limit?: number | null; no_show_limit_action?: string | null },
  noShows: number,
): "none" | "confirm" | "block" {
  const action = resolveNoShowLimitAction(venue.no_show_limit_action);
  if (action === "off") return "none";
  return noShows >= resolveNoShowLimit(venue.no_show_limit) ? action : "none";
}
