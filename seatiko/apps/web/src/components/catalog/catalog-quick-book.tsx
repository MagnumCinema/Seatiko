"use client";

import { useCallback, useRef, useState, type ReactNode } from "react";
import { BookingPopup } from "@/components/booking-popup";
import { useLocale } from "@/components/locale-provider";
import { useToast } from "@/components/ui/toast-provider";
import { fetchTables, fetchVenue, type Table, type Venue } from "@/lib/api";

/**
 * "Quick booking" straight from the catalog (cards and the map view): loads the venue and
 * its tables, then opens the same booking popup as /venues/[id] (sign-in inside it when
 * the guest is signed out). A venue that turns out to have no tables gets a notice instead.
 */
export function useCatalogQuickBook(onBooked?: () => void): {
  open: (venueId: string) => void;
  loadingId: string | null;
  popup: ReactNode;
} {
  const { t } = useLocale();
  const toast = useToast();
  const [target, setTarget] = useState<{ venue: Venue; tables: Table[] } | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const busy = useRef(false);

  const open = useCallback(
    (venueId: string) => {
      if (busy.current) return;
      busy.current = true;
      setLoadingId(venueId);
      Promise.all([fetchVenue(venueId), fetchTables(venueId)])
        .then(([venue, tables]) => {
          if (tables.length === 0) {
            toast.show({ message: t("venue.booking_soon_title") });
            return;
          }
          setTarget({ venue, tables });
        })
        .catch(() => toast.show({ message: t("common.error"), tone: "error" }))
        .finally(() => {
          busy.current = false;
          setLoadingId(null);
        });
    },
    [t, toast],
  );

  const popup = target ? (
    <BookingPopup
      key={target.venue.id}
      venue={target.venue}
      table={null}
      tables={target.tables}
      open
      onClose={() => setTarget(null)}
      onBooked={onBooked}
    />
  ) : null;

  return { open, loadingId, popup };
}
