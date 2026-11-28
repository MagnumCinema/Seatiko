"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale } from "@/components/locale-provider";
import { useToast } from "@/components/ui/toast-provider";
import { updateMe, type User } from "@/lib/api";
import {
  addFavoriteVenue,
  loadGuestLocalPrefs,
  removeFavoriteVenue,
  saveGuestLocalPrefs,
} from "@/lib/guest-local-prefs";
import { toggleFavoriteId } from "@/lib/venue-page";

/** Favorites of a guest who is not signed in (browser only; shared by /venues and /venues/[id]). */
export const GUEST_FAVORITES_ID = "guest-local";

export type FavoriteTarget = { id: string; name: string };
export type FavoriteToastCopy = { added: string; removed: string };

/** Keep a browser favorites list (with names, for /account) in step with a heart. */
function syncLocalFavorite(storageId: string, venue: FavoriteTarget, adding: boolean) {
  const prefs = loadGuestLocalPrefs(storageId);
  saveGuestLocalPrefs(
    storageId,
    adding
      ? addFavoriteVenue(prefs, { venueId: venue.id, name: venue.name })
      : removeFavoriteVenue(prefs, venue.id),
  );
}

/**
 * Favorite venues of the current visitor. Signed in: the account list (`user.favorite_venues`,
 * saved with PATCH /me, one request at a time so quick taps on several hearts all land);
 * signed out: this browser's list. Removing shows a toast with Undo.
 */
export function useVenueFavorites(onUserUpdated?: (user: User) => void) {
  const { t } = useLocale();
  const toast = useToast();
  const [ids, setIdsState] = useState<readonly string[]>([]);
  // Refs, not state, so Undo in a toast created several renders ago acts on today's list.
  const idsRef = useRef<readonly string[]>([]);
  const confirmedRef = useRef<readonly string[]>([]);
  const userRef = useRef<User | null>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingRef = useRef(0);
  const onUserRef = useRef(onUserUpdated);
  useEffect(() => {
    onUserRef.current = onUserUpdated;
  }, [onUserUpdated]);

  const setIds = useCallback((next: readonly string[]) => {
    idsRef.current = next;
    setIdsState(next);
  }, []);

  /** Call with the signed-in user (or null) whenever it is known or changes. */
  const load = useCallback(
    (user: User | null) => {
      userRef.current = user;
      const next = user
        ? (user.favorite_venues ?? [])
        : loadGuestLocalPrefs(GUEST_FAVORITES_ID).favorites.map((f) => f.venueId);
      confirmedRef.current = next;
      setIds(next);
    },
    [setIds],
  );

  const toggle = useCallback(
    function toggle(venue: FavoriteTarget, copy: FavoriteToastCopy, undo = false) {
      const next = toggleFavoriteId(idsRef.current, venue.id);
      const adding = next.length > idsRef.current.length;
      setIds(next);
      const announce = () => {
        if (undo) return;
        toast.show(
          adding
            ? { message: copy.added, tone: "success", duration: 2500 }
            : {
                message: copy.removed,
                actionLabel: t("booking.undo"),
                onAction: () => toggle(venue, copy, true),
              },
        );
      };

      if (!userRef.current) {
        syncLocalFavorite(GUEST_FAVORITES_ID, venue, adding);
        confirmedRef.current = next;
        announce();
        return;
      }

      pendingRef.current += 1;
      queueRef.current = queueRef.current.then(async () => {
        try {
          // A later tap (or a failure before this one) already undid this change: nothing to send.
          if (idsRef.current.includes(venue.id) !== adding) return;
          const sent = [...idsRef.current];
          const updated = await updateMe({ favorite_venues: sent });
          userRef.current = updated;
          confirmedRef.current = updated.favorite_venues ?? sent;
          // /account shows its cached list (with names) first, so keep it in step.
          syncLocalFavorite(updated.id, venue, adding);
          onUserRef.current?.(updated);
          if (pendingRef.current === 1) setIds(confirmedRef.current);
          announce();
        } catch {
          setIds(confirmedRef.current);
          toast.show({ message: t("hero.fav_failed"), tone: "error" });
        } finally {
          pendingRef.current -= 1;
        }
      });
    },
    [setIds, t, toast],
  );

  const has = useCallback((venueId: string) => ids.includes(venueId), [ids]);

  return { ids, has, load, toggle };
}
