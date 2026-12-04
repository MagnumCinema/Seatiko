"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ModalBody, ModalFooter, ModalHeader, ModalShell } from "@/components/ui/modal-shell";

export type SheetDraft<Sort extends string> = { city: string; price: number; sort: Sort };

type Option<V> = { value: V; label: string };

type CatalogFilterSheetProps<Sort extends string> = {
  open: boolean;
  onClose: () => void;
  initial: SheetDraft<Sort>;
  defaults: SheetDraft<Sort>;
  cities: Option<string>[];
  prices: Option<number>[];
  sorts: Option<Sort>[];
  /** How many venues the draft would show (for "Show N"); may hit the API. */
  countFor: (draft: SheetDraft<Sort>) => number | Promise<number>;
  onApply: (draft: SheetDraft<Sort>) => void;
  copy: {
    title: string;
    city: string;
    price: string;
    sort: string;
    reset: string;
    apply: string;
  };
};

/**
 * Phone filters (≤ 720px): city, price and sorting in a bottom sheet. Changes are a draft
 * until "Show N"; closing the sheet keeps the catalog as it was.
 */
export function CatalogFilterSheet<Sort extends string>(props: CatalogFilterSheetProps<Sort>) {
  if (!props.open) return null;
  return <SheetContent {...props} />;
}

function SheetContent<Sort extends string>({
  onClose,
  initial,
  defaults,
  cities,
  prices,
  sorts,
  countFor,
  onApply,
  copy,
}: CatalogFilterSheetProps<Sort>) {
  const [draft, setDraft] = useState(initial);
  const [count, setCount] = useState<number | null>(null);
  const [countKey, setCountKey] = useState(0);

  // Re-count when the draft changes (GET /venues total for the sheet apply label).
  useEffect(() => {
    let alive = true;
    const result = countFor(draft);
    void Promise.resolve(result).then(
      (value) => {
        if (alive) setCount(value);
      },
      () => {
        if (alive) setCount(null);
      },
    );
    return () => {
      alive = false;
    };
  }, [countFor, draft, countKey]);

  function group<V extends string | number>(
    id: string,
    title: string,
    options: Option<V>[],
    value: V,
    pick: (value: V) => void,
  ) {
    return (
      <div className="cat-sheet-group" role="group" aria-labelledby={id}>
        <p id={id} className="cat-sheet-label">
          {title}
        </p>
        <div className="cat-sheet-chips">
          {options.map((option) => (
            <button
              key={String(option.value)}
              type="button"
              className="chip"
              aria-pressed={option.value === value}
              onClick={() => {
                setCount(null);
                pick(option.value);
                setCountKey((key) => key + 1);
              }}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
    );
  }

  const applyLabel = copy.apply.replace("{count}", count == null ? "…" : String(count));

  return (
    <ModalShell open onClose={onClose} size="sm" labelledBy="cat-sheet-title" className="cat-sheet">
      <ModalHeader title={copy.title} titleId="cat-sheet-title" onClose={onClose} />
      <ModalBody>
        {cities.length > 1
          ? group("cat-sheet-city", copy.city, cities, draft.city, (city) => setDraft((d) => ({ ...d, city })))
          : null}
        {group("cat-sheet-price", copy.price, prices, draft.price, (price) => setDraft((d) => ({ ...d, price })))}
        {group("cat-sheet-sort", copy.sort, sorts, draft.sort, (sort) => setDraft((d) => ({ ...d, sort })))}
      </ModalBody>
      <ModalFooter>
        <Button
          variant="secondary"
          onClick={() => {
            setCount(null);
            setDraft(defaults);
            setCountKey((key) => key + 1);
          }}
        >
          {copy.reset}
        </Button>
        <Button
          disabled={count == null}
          onClick={() => {
            onApply(draft);
            onClose();
          }}
        >
          {applyLabel}
        </Button>
      </ModalFooter>
    </ModalShell>
  );
}
