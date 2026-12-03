"use client";

import { useSyncExternalStore } from "react";
import { EMPTY_LAYOUT, parseLayout, type FloorLayout } from "@/lib/floor-layout";
import { FLOOR_LAYOUT_EVENT, hasServerFloorLayout, serverFloorLayout } from "@/lib/floor-layout-cache";

/**
 * Where the bar / kitchen / entrance and table rotation of a venue are kept.
 *
 * The server keeps the layout with the tables (BACKEND_TASKS №28) and sends it with them; that copy
 * wins. Before it did, the cabinet saved the layout in this browser's localStorage, per venue: it is
 * still read when the server has none, and the cabinet moves it to the server.
 */
const PREFIX = "seatiko:floor-layout:";
const CHANGE_EVENT = FLOOR_LAYOUT_EVENT;

const key = (venueId: string) => `${PREFIX}${venueId}`;

function readRaw(venueId: string): string | null {
  try {
    return window.localStorage.getItem(key(venueId));
  } catch {
    return null;
  }
}

const cache = new Map<string, { raw: string | null; layout: FloorLayout }>();

const fromServer = new Map<string, { raw: unknown; layout: FloorLayout }>();

/** The layout of `venueId`: the server's when it sent one, else the one saved in this browser. */
export function readFloorLayout(venueId: string): FloorLayout {
  if (typeof window === "undefined" || !venueId) return EMPTY_LAYOUT;
  const server = serverFloorLayout(venueId);
  if (server) {
    const hit = fromServer.get(venueId);
    if (hit && hit.raw === server) return hit.layout;
    const layout = parseLayout(server);
    fromServer.set(venueId, { raw: server, layout });
    return layout;
  }
  return readLocalFloorLayout(venueId);
}

/** True when the server sent the tables of `venueId` without a layout (nothing saved there yet). */
export function serverHasNoLayout(venueId: string): boolean {
  return hasServerFloorLayout(venueId) && !serverFloorLayout(venueId);
}

/** The layout this browser saved before the server kept layouts (empty when none). */
export function readLocalFloorLayout(venueId: string): FloorLayout {
  if (typeof window === "undefined" || !venueId) return EMPTY_LAYOUT;
  const raw = readRaw(venueId);
  const hit = cache.get(venueId);
  if (hit && hit.raw === raw) return hit.layout;
  let layout = EMPTY_LAYOUT;
  if (raw) {
    try {
      layout = parseLayout(JSON.parse(raw));
    } catch {
      layout = EMPTY_LAYOUT;
    }
  }
  cache.set(venueId, { raw, layout });
  return layout;
}

/** Forgets the browser's copy once the server has the layout. */
export function dropLocalFloorLayout(venueId: string) {
  if (typeof window === "undefined" || !venueId) return;
  try {
    window.localStorage.removeItem(key(venueId));
  } catch {
    // Storage unavailable: nothing to drop.
  }
}

function subscribe(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (!event.key || event.key.startsWith(PREFIX)) onChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

/** The venue's stored layout, updated live when it is saved here or in another tab. */
export function useFloorLayout(venueId: string | undefined): FloorLayout {
  return useSyncExternalStore(
    subscribe,
    () => (venueId ? readFloorLayout(venueId) : EMPTY_LAYOUT),
    () => EMPTY_LAYOUT,
  );
}
