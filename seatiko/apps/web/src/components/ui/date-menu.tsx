"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  addMonths,
  dayCellState,
  dayKey,
  monthStart,
  monthWeeks,
  parseDayKey,
  startOfDay,
  weekdayHeads,
} from "@/lib/date-picker";

type Locale = "ru" | "en" | "ro";

/**
 * Compact custom day field (SelectMenu-style trigger + calendar popover).
 * Used in the cabinet shift planner so native `type="date"` is never shown.
 */
export function DateMenu({
  id,
  label,
  value,
  onChange,
  locale,
  placeholder,
  clearLabel,
  min,
  max,
  required,
  disabled,
}: {
  id?: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  locale: Locale;
  placeholder: string;
  clearLabel?: string;
  min?: Date;
  max?: Date;
  required?: boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number } | null>(null);
  const selected = value ? parseDayKey(value) : null;
  const today = useMemo(() => startOfDay(new Date()), []);
  const rangeMin = min ?? new Date(today.getFullYear() - 1, 0, 1);
  const rangeMax = max ?? new Date(today.getFullYear() + 2, 11, 31);
  const [anchor, setAnchor] = useState<Date>(() => selected ?? today);
  const month = useMemo(() => monthStart(anchor), [anchor]);
  const weeks = useMemo(() => monthWeeks(month), [month]);
  const heads = useMemo(() => weekdayHeads(locale), [locale]);
  const monthTitle = useMemo(() => {
    const raw = month.toLocaleDateString(locale, { month: "long", year: "numeric" });
    return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : raw;
  }, [month, locale]);
  const prevMonth = addMonths(month, -1);
  const nextMonth = addMonths(month, 1);
  const canPrev =
    new Date(prevMonth.getFullYear(), prevMonth.getMonth() + 1, 0).getTime() >= startOfDay(rangeMin).getTime();
  const canNext = startOfDay(nextMonth).getTime() <= startOfDay(rangeMax).getTime();
  const display = selected
    ? selected.toLocaleDateString(locale, { day: "2-digit", month: "2-digit", year: "numeric" })
    : placeholder;

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const place = () => {
      const rect = triggerRef.current!.getBoundingClientRect();
      const width = Math.min(Math.max(300, rect.width), window.innerWidth - 24);
      const left = Math.min(Math.max(12, rect.left), window.innerWidth - width - 12);
      const popH = popoverRef.current?.offsetHeight ?? 340;
      const below = rect.bottom + 6;
      const top =
        below + popH > window.innerHeight - 12 && rect.top - 6 - popH > 12
          ? rect.top - 6 - popH
          : Math.min(below, window.innerHeight - popH - 12);
      setCoords({ top, left, width });
    };
    place();
    const frame = requestAnimationFrame(place);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, monthTitle, value]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const popover =
    open && coords && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={popoverRef}
            className="date-menu-popover"
            role="dialog"
            aria-label={label}
            style={{ top: coords.top, left: coords.left, width: coords.width }}
          >
            <div className="day-picker-cal date-menu-cal">
              <div className="day-picker-cal-head">
                <button
                  type="button"
                  className="btn btn--secondary btn--sm btn--icon"
                  disabled={!canPrev}
                  aria-label="‹"
                  onClick={() => setAnchor(prevMonth)}
                >
                  ‹
                </button>
                <strong aria-live="polite">{monthTitle}</strong>
                <button
                  type="button"
                  className="btn btn--secondary btn--sm btn--icon"
                  disabled={!canNext}
                  aria-label="›"
                  onClick={() => setAnchor(nextMonth)}
                >
                  ›
                </button>
              </div>
              <div className="day-picker-grid" role="grid">
                <div className="day-picker-row is-heads" role="row">
                  {heads.map((head) => (
                    <span key={head} role="columnheader" className="day-picker-wd">
                      {head}
                    </span>
                  ))}
                </div>
                {weeks.map((week) => (
                  <div key={dayKey(week[0])} className="day-picker-row" role="row">
                    {week.map((day) => {
                      const cell = dayCellState({
                        date: day,
                        min: rangeMin,
                        max: rangeMax,
                        today,
                        selected,
                        isClosed: () => false,
                        month,
                      });
                      return (
                        <span key={cell.key} role="gridcell" className="day-picker-cell-wrap">
                          <button
                            type="button"
                            className={[
                              "day-picker-cell",
                              cell.outside ? "is-outside" : "",
                              cell.today ? "is-today" : "",
                              cell.selected ? "is-active" : "",
                            ]
                              .filter(Boolean)
                              .join(" ")}
                            disabled={!cell.enabled}
                            onClick={() => {
                              onChange(dayKey(day));
                              setOpen(false);
                            }}
                          >
                            {day.getDate()}
                          </button>
                        </span>
                      );
                    })}
                  </div>
                ))}
              </div>
              {clearLabel && value ? (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm date-menu-clear"
                  onClick={() => {
                    onChange("");
                    setOpen(false);
                  }}
                >
                  {clearLabel}
                </button>
              ) : null}
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <div className="date-menu" ref={rootRef}>
      <label className="shift-field-label" htmlFor={id}>
        {label}
        {required ? <span className="date-menu-req" aria-hidden="true"> *</span> : null}
      </label>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        className={`date-menu-trigger${open ? " is-open" : ""}${value ? "" : " is-empty"}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (disabled) return;
          if (!open) setAnchor(monthStart(selected ?? today));
          setOpen(!open);
        }}
      >
        <span>{display}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {popover}
    </div>
  );
}
