"use client";

import { useMemo, useState } from "react";
import { RoleBadge } from "@/components/cabinet-roles";
import { SelectMenu } from "@/components/ui/select-menu";
import { DateMenu } from "@/components/ui/date-menu";
import { IntervalFields, memberName, type Interval } from "@/components/shift-dialogs";
import {
  fill,
  formatDate,
  plural,
  ShiftDialog,
  weekdayNames,
  type CabinetCopy,
  type Locale,
} from "@/components/shift-ui";
import type { CreateShiftPatternInput, ShiftPattern, UpdateShiftPatternInput, WorkShift } from "@/lib/api";
import { parseDayKey, startOfDay } from "@/lib/date-picker";
import {
  addDays,
  addMonths,
  formatTime,
  generatePattern,
  type Pattern,
  type ScheduleContext,
  type StaffingByRole,
  type TeamMode,
} from "@/lib/shift-schedule";
import type { RoleGroup } from "@/lib/venue-roles";

type Kind = "2/2" | "5/2" | "weekdays";
type Period = "1w" | "2w" | "4w" | "month";

export function periodEnd(from: string, period: Period): string {
  if (period === "month") return addDays(addMonths(from, 1), -1);
  return addDays(from, period === "1w" ? 6 : period === "2w" ? 13 : 27);
}

function cycleOf(kind: Exclude<Kind, "weekdays">): { on: number; off: number } {
  return kind === "5/2" ? { on: 5, off: 2 } : { on: 2, off: 2 };
}

function kindOfPattern(p: ShiftPattern): Kind {
  if (p.kind === "weekdays") return "weekdays";
  if (p.on_days === 5 && p.off_days === 2) return "5/2";
  return "2/2";
}

function patternTitle(p: ShiftPattern, copy: CabinetCopy["shiftPlan"], locale: Locale): string {
  if (p.kind === "weekdays") {
    const names = weekdayNames(locale);
    const days = (p.weekdays ?? []).map((d) => names[d - 1]).filter(Boolean).join(", ");
    return `${copy.patternWeekdays}${days ? `: ${days}` : ""}`;
  }
  return `${p.on_days}/${p.off_days}`;
}

/** "12, 13, 19 дек." — short list of dates. */
function datesText(dates: string[], locale: Locale): string {
  const shown = dates.slice(0, 6).map((d) => formatDate(d, locale, { day: "numeric", month: "short" }));
  return dates.length > 6 ? `${shown.join(", ")}…` : shown.join(", ");
}

export type GeneratorApply =
  | { mode: "create"; body: CreateShiftPatternInput; previewCount: number }
  | { mode: "update"; patternId: string; body: UpdateShiftPatternInput; previewCount: number };

/** Stable schedule generator: 2/2, 5/2 or weekdays → preview → apply via shift-patterns. */
export function GeneratorDialog({
  initialFrom,
  editing,
  groups,
  groupTitle,
  roleName,
  shifts,
  staffing,
  ctx,
  today,
  locale,
  copy,
  busy,
  onClose,
  onApply,
}: {
  initialFrom: string;
  /** When set, the dialog edits this series from a chosen date (PATCH). */
  editing?: ShiftPattern | null;
  groups: RoleGroup[];
  groupTitle: (g: RoleGroup) => string;
  roleName: (key: string) => string;
  shifts: WorkShift[];
  staffing: StaffingByRole;
  ctx: ScheduleContext;
  today: string;
  locale: Locale;
  copy: CabinetCopy;
  busy: boolean;
  onClose: () => void;
  onApply: (payload: GeneratorApply) => Promise<boolean>;
}) {
  const p = copy.shiftPlan;
  const isEdit = Boolean(editing);
  const [kind, setKind] = useState<Kind>(() => (editing ? kindOfPattern(editing) : "2/2"));
  const [weekdays, setWeekdays] = useState<number[]>(() => editing?.weekdays ?? [1, 2, 3, 4, 5]);
  const [teamMode, setTeamMode] = useState<TeamMode>("alternate");
  const [from, setFrom] = useState(() => (editing ? (editing.start_date < today ? today : editing.start_date) : initialFrom));
  const [period, setPeriod] = useState<Period>("2w");
  const [endDate, setEndDate] = useState(() => editing?.end_date ?? periodEnd(initialFrom, "2w"));
  const [anchor, setAnchor] = useState(() => editing?.start_date ?? initialFrom);
  const [anchorTouched, setAnchorTouched] = useState(Boolean(editing));
  const [continueRhythm, setContinueRhythm] = useState(!editing);
  const [first, setFirst] = useState<Interval>(() => ({
    start: editing?.start_time ?? "10:00",
    end: editing?.end_time ?? "22:00",
  }));
  const [second, setSecond] = useState<Interval | null>(null);
  const [note, setNote] = useState(() => editing?.note ?? "");
  const [selected, setSelected] = useState<string[]>(() => editing?.staff.map((s) => s.staff_id) ?? []);

  const to = isEdit ? endDate : periodEnd(from, period);
  const pattern: Pattern = useMemo(() => {
    if (kind === "weekdays") return { kind: "weekdays", days: weekdays };
    const c = cycleOf(kind);
    return { kind: "cycle", on: c.on, off: c.off };
  }, [kind, weekdays]);
  const members = useMemo(
    () => groups.flatMap((g) => g.members.filter((m) => selected.includes(m.id)).map((m) => ({ id: m.id, role: m.role }))),
    [groups, selected],
  );
  const selectedRoles = [...new Set(members.map((m) => m.role))];
  const hasMinimums = selectedRoles.some((r) => (staffing[r] ?? []).length > 0);
  const minDate = useMemo(() => startOfDay(parseDayKey(today) ?? new Date()), [today]);
  const maxDate = useMemo(() => {
    const d = parseDayKey(today) ?? new Date();
    return startOfDay(new Date(d.getFullYear() + 1, d.getMonth(), d.getDate()));
  }, [today]);

  // Edit: ignore this series' future shifts so the preview matches what PATCH will rebuild.
  const existingForPreview = useMemo(() => {
    if (!editing) return shifts;
    return shifts.filter((s) => !(s.pattern_id === editing.id && s.date >= from));
  }, [editing, shifts, from]);

  const fixedPhases = useMemo(() => {
    if (!editing || editing.kind !== "cycle") return undefined;
    const map = new Map<string, number>();
    for (const s of editing.staff) {
      if (selected.includes(s.staff_id)) map.set(s.staff_id, s.phase ?? 0);
    }
    return map;
  }, [editing, selected]);

  const result = useMemo(() => {
    if (!members.length || (pattern.kind === "weekdays" && !pattern.days.length)) return null;
    if (to < from) return null;
    return generatePattern({
      pattern,
      anchor: kind === "weekdays" ? from : isEdit && editing ? editing.start_date : anchor,
      from,
      to,
      intervals: [{ start: first.start, end: first.end }],
      members,
      teamMode: isEdit ? "team_a" : teamMode,
      continueRhythm: isEdit ? false : continueRhythm,
      fillToMinimum: false,
      fixedPhases,
      staffing,
      existing: existingForPreview,
      ctx,
    });
  }, [pattern, kind, anchor, from, to, first, members, teamMode, continueRhythm, staffing, existingForPreview, ctx, isEdit, editing, fixedPhases]);

  const applyStaff = useMemo(() => {
    if (!result) return [];
    return members.map((m) => ({ staff_id: m.id, phase: result.phases.get(m.id)?.phase ?? 0 }));
  }, [result, members]);

  const skippedBy = (codes: string[]) => result?.skipped.filter((s) => codes.includes(s.reason.code)).length ?? 0;
  const skipParts = [
    [p.skipOverlap, skippedBy(["overlap"])],
    [p.skipDuplicate, skippedBy(["duplicate"])],
    [p.skipRest, skippedBy(["short_rest"])],
    [p.skipEnded, skippedBy(["ended"])],
    [p.skipDays, skippedBy(["too_many_days"])],
    [p.skipInvalid, skippedBy(["invalid_time", "zero_length"])],
  ].filter(([, n]) => (n as number) > 0) as [string, number][];
  const shortByRole = result ? shortDaysByRoleSafe(result.shortages) : new Map<string, string[]>();
  const names = weekdayNames(locale);
  const cycleOn = kind === "5/2" ? 5 : 2;
  const datePlaceholder = formatDate(today, locale, { day: "2-digit", month: "2-digit", year: "numeric" });

  async function submit() {
    if (!result || busy || !result.accepted.length || !applyStaff.length) return;
    const text = note.trim();
    if (isEdit && editing) {
      const body: UpdateShiftPatternInput = {
        from_date: from,
        end_date: to,
        start_time: first.start,
        end_time: first.end,
        staff: applyStaff,
        ...(text ? { note: text } : { note: "" }),
      };
      await onApply({ mode: "update", patternId: editing.id, body, previewCount: result.accepted.length });
      return;
    }
    const c = kind === "weekdays" ? null : cycleOf(kind);
    const body: CreateShiftPatternInput = {
      kind: kind === "weekdays" ? "weekdays" : "cycle",
      ...(c ? { on_days: c.on, off_days: c.off } : { weekdays }),
      start_date: kind === "weekdays" ? from : anchor,
      end_date: to,
      start_time: first.start,
      end_time: first.end,
      staff: applyStaff,
      ...(text ? { note: text } : {}),
    };
    await onApply({ mode: "create", body, previewCount: result.accepted.length });
  }

  return (
    <ShiftDialog
      open
      onClose={onClose}
      size="wide"
      title={isEdit ? p.editSeriesTitle : copy.plannerRecurringModalTitle}
      sub={isEdit ? fill(p.editSeriesSub, { name: editing ? patternTitle(editing, p, locale) : "" }) : p.genSub}
      closeLabel={copy.opsMenuCancel}
    >
      <form
        className="cabinet-shift-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {!isEdit && (
          <div className="cabinet-shift-field-group">
            <span className="shift-field-label">{copy.plannerRecurringPattern}</span>
            <div className="seg cabinet-shift-role-toggle shift-segmented" role="group">
              {(
                [
                  ["2/2", p.pattern22],
                  ["5/2", p.pattern52],
                  ["weekdays", p.patternWeekdays],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={kind === value}
                  className={`seg-item cabinet-shift-role-btn${kind === value ? " is-active" : ""}`}
                  onClick={() => setKind(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}

        {isEdit && editing && (
          <p className="shift-dialog-hint">
            <strong>{patternTitle(editing, p, locale)}</strong>
            {" · "}
            {editing.start_time}–{editing.end_time}
            {" · "}
            {formatDate(editing.start_date, locale, { day: "numeric", month: "short" })}
            {" – "}
            {formatDate(editing.end_date, locale, { day: "numeric", month: "short", year: "numeric" })}
          </p>
        )}

        {kind === "weekdays" && !isEdit ? (
          <div className="cabinet-shift-field-group">
            <span className="shift-field-label">{p.workDays}</span>
            <div className="cabinet-planner-weekday-pills" role="group" aria-label={p.workDays}>
              {names.map((label, i) => {
                const day = i + 1;
                const on = weekdays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={on}
                    className={`chip cabinet-planner-weekday-pill${on ? " is-active" : ""}`}
                    onClick={() => setWeekdays((prev) => (on ? prev.filter((d) => d !== day) : [...prev, day].sort()))}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          !isEdit && (
            <div className="cabinet-shift-field-group">
              <span className="shift-field-label">{p.teamsLabel}</span>
              <div className="cabinet-wave-selector">
                {(
                  [
                    ["alternate", p.teamAlt, p.teamAltHint],
                    ["team_a", p.teamA, p.teamAHint],
                    ["team_b", p.teamB, fill(p.teamBHint, { n: cycleOn })],
                  ] as const
                ).map(([value, label, hint]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={teamMode === value}
                    className={`cabinet-wave-btn ${teamMode === value ? "active" : ""}`}
                    onClick={() => setTeamMode(value)}
                  >
                    <strong>{label}</strong>
                    <small>{hint}</small>
                  </button>
                ))}
              </div>
            </div>
          )
        )}

        <div className="cabinet-shift-time-row">
          <DateMenu
            id="gen-from"
            label={isEdit ? p.fromChangeLabel : p.fromLabel}
            value={from}
            onChange={(v) => {
              if (!v) return;
              setFrom(v);
              if (!isEdit && !anchorTouched) setAnchor(v);
              if (!isEdit) setEndDate(periodEnd(v, period));
            }}
            locale={locale}
            placeholder={datePlaceholder}
            min={minDate}
            max={maxDate}
            required
          />
          {isEdit ? (
            <DateMenu
              id="gen-end"
              label={p.endLabel}
              value={endDate}
              onChange={(v) => {
                if (v) setEndDate(v);
              }}
              locale={locale}
              placeholder={datePlaceholder}
              min={minDate}
              max={maxDate}
              required
            />
          ) : (
            <div className="cabinet-shift-field-group">
              <label htmlFor="gen-period">{p.periodLabel}</label>
              <SelectMenu
                id="gen-period"
                value={period}
                onChange={(v) => {
                  const next = v as Period;
                  setPeriod(next);
                  setEndDate(periodEnd(from, next));
                }}
                options={[
                  { value: "1w", label: p.period1w },
                  { value: "2w", label: p.period2w },
                  { value: "4w", label: p.period4w },
                  { value: "month", label: p.periodMonth },
                ]}
              />
            </div>
          )}
        </div>
        <p className="shift-dialog-hint">
          {formatDate(from, locale, { day: "numeric", month: "short" })} – {formatDate(to, locale, { day: "numeric", month: "short", year: "numeric" })}
        </p>

        {kind !== "weekdays" && !isEdit && (
          <DateMenu
            id="gen-anchor"
            label={p.anchorLabel}
            value={anchor}
            onChange={(v) => {
              if (!v) return;
              setAnchor(v);
              setAnchorTouched(true);
            }}
            locale={locale}
            placeholder={datePlaceholder}
            min={minDate}
            max={maxDate}
            required
          />
        )}
        {kind !== "weekdays" && !isEdit && <small className="shift-field-hint">{p.anchorHint}</small>}

        {/* Series API has one interval; split is only for one-off assign. */}
        <IntervalFields idPrefix="gen" date={from} first={first} second={second} onFirst={setFirst} onSecond={setSecond} allowSplit={false} copy={copy} />

        {!isEdit && kind !== "weekdays" && (
          <div className="shift-checks">
            <label className="cabinet-shift-split-toggle">
              <input type="checkbox" checked={continueRhythm} onChange={(e) => setContinueRhythm(e.target.checked)} />
              <span>{p.continueRhythm}</span>
            </label>
          </div>
        )}

        <div className="cabinet-shift-roles-split">
          {groups.length === 0 && <p className="fa-muted">{copy.roles.plannerEmptyRoles}</p>}
          {groups.map((group) => {
            const ids = group.members.map((m) => m.id);
            const here = ids.filter((id) => selected.includes(id)).length;
            return (
              <div key={group.role.key} className="cabinet-shift-field-group">
                <div className="cabinet-shift-staff-header">
                  <span className="shift-field-label">
                    <RoleBadge label={groupTitle(group)} color={group.role.color} /> ({here})
                  </span>
                  <div className="cabinet-shift-staff-bulk-actions">
                    <button type="button" className="btn btn--link cabinet-shift-bulk-btn" onClick={() => setSelected((prev) => [...new Set([...prev, ...ids])])}>
                      {copy.opsScheduleSelectAll}
                    </button>
                    <button type="button" className="btn btn--link cabinet-shift-bulk-btn" onClick={() => setSelected((prev) => prev.filter((id) => !ids.includes(id)))}>
                      {copy.opsScheduleDeselectAll}
                    </button>
                  </div>
                </div>
                <div className="cabinet-shift-staff-grid">
                  {group.members.map((m) => {
                    const on = selected.includes(m.id);
                    const name = memberName(m);
                    const phase = result?.phases.get(m.id);
                    const tag = !on || !phase ? null : phase.source === "rhythm" ? p.rhythmTag : phase.source === "team_b" ? p.teamTagB : p.teamTagA;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        aria-pressed={on}
                        className={`cabinet-shift-staff-pill ${on ? "selected" : ""}`}
                        onClick={() => setSelected((prev) => (on ? prev.filter((id) => id !== m.id) : [...prev, m.id]))}
                      >
                        <span className="cabinet-shift-checkbox" aria-hidden="true">
                          {on ? "✓" : ""}
                        </span>
                        <span className="cabinet-staff-avatar xs" aria-hidden="true">
                          {name.slice(0, 2).toUpperCase()}
                        </span>
                        <span className="cabinet-shift-staff-pill-name">{name}</span>
                        {tag && kind !== "weekdays" && (
                          <span className={`cabinet-wave-chip ${phase?.source === "team_b" ? "wave-b" : phase?.source === "rhythm" ? "wave-r" : "wave-a"}`}>{tag}</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        <div className="cabinet-shift-field-group">
          <label htmlFor="gen-note">{copy.opsScheduleNoteLabel}</label>
          <input
            id="gen-note"
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={copy.opsScheduleNotePlaceholder}
            className="cabinet-shift-input"
          />
        </div>

        {result && (
          <div className="shift-gen-preview" aria-live="polite">
            <p>
              <strong>{fill(isEdit ? p.previewUpdate : p.previewCreate, { count: result.accepted.length })}</strong>
            </p>
            {skipParts.length > 0 && (
              <p className="muted">
                {fill(p.previewSkipped, { count: result.skipped.length })}: {skipParts.map(([label, n]) => fill(label, { count: n })).join(", ")}
              </p>
            )}
            {hasMinimums &&
              (shortByRole.size > 0 ? (
                <div className="shift-gen-short">
                  <strong>{p.previewShort}</strong>
                  <ul>
                    {[...shortByRole].map(([role, days]) => {
                      const hours = [
                        ...new Set(
                          (result?.shortages ?? [])
                            .filter((s) => s.role === role)
                            .flatMap((s) => s.coverage.gaps.map((g) => `${formatTime(g.from)}–${formatTime(g.to)}`)),
                        ),
                      ];
                      return (
                        <li key={role}>
                          {roleName(role)} — {days.length} {plural(days.length, p.dayForms, locale)}: {datesText(days, locale)}
                          {hours.length > 0 && <> ({hours.slice(0, 3).join(", ")})</>}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : (
                <p className="ok">{p.previewCovered}</p>
              ))}
            <p className="muted small">{p.seriesNote}</p>
          </div>
        )}

        <div className="cabinet-shift-actions">
          <button type="submit" className="btn btn--primary btn--md" disabled={busy || !result || !result.accepted.length}>
            {fill(isEdit ? p.applyUpdateCount : p.createCount, { count: result?.accepted.length ?? 0 })}
          </button>
          <button type="button" className="btn btn--ghost btn--md" disabled={busy} onClick={onClose}>
            {copy.opsMenuCancel}
          </button>
        </div>
      </form>
    </ShiftDialog>
  );
}

function shortDaysByRoleSafe(shortages: { role: string; date: string }[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const s of shortages) {
    const list = map.get(s.role) ?? [];
    if (!list.includes(s.date)) list.push(s.date);
    map.set(s.role, list);
  }
  return map;
}
