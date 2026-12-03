/**
 * Floor layouts (bar, kitchen, entrance, table rotation) as the server returned them with a venue's
 * tables (BACKEND_TASKS №28). Kept outside React so the API client can fill it; `floor-layout-store`
 * reads it first and falls back to what this browser saved before the server kept layouts.
 */
export const FLOOR_LAYOUT_EVENT = "seatiko:floor-layout";

const known = new Map<string, unknown>();

/** The raw layout the server sent for `venueId`: undefined = not loaded, null = none saved. */
export function serverFloorLayout(venueId: string): unknown {
  return known.get(venueId);
}

export function hasServerFloorLayout(venueId: string): boolean {
  return known.has(venueId);
}

/** Remembers the layout sent with the tables of `venueId` (both ids when an application was published). */
export function rememberFloorLayout(venueIds: Array<string | undefined>, raw: unknown) {
  let changed = false;
  for (const id of venueIds) {
    if (!id) continue;
    if (known.has(id) && JSON.stringify(known.get(id)) === JSON.stringify(raw ?? null)) continue;
    known.set(id, raw ?? null);
    changed = true;
  }
  if (changed && typeof window !== "undefined") window.dispatchEvent(new CustomEvent(FLOOR_LAYOUT_EVENT));
}
