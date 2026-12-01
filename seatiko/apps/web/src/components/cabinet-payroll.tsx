"use client";

import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { useLocale } from "@/components/locale-provider";
import {
  ApiError,
  createPayAdjustment,
  createPayPeriod,
  createPayRule,
  deletePayAdjustment,
  deletePayRule,
  downloadPayExport,
  fetchPayrollReport,
  listPayAdjustments,
  listPayPeriods,
  listPayRules,
  listRevenueDays,
  listVenueStaff,
  listVenueRoles,
  lockPayPeriod,
  markShiftsWorkedAsPlanned,
  setRevenueDay,
  type CommissionBasis,
  type PayAdjustment,
  type PayAdjustmentKind,
  type PayPeriod,
  type PayRule,
  type PayrollReport,
  type PayType,
  type StaffMember,
  type VenueRole,
} from "@/lib/api";
import { getSiteCopy } from "@/lib/site-copy";

const PAY_TYPES: PayType[] = ["HOURLY", "PER_SHIFT", "MONTHLY", "NONE"];
const BASES: CommissionBasis[] = ["NONE", "PERSONAL_SALES", "SHIFT_SALES", "VENUE_SALES"];
const KINDS: PayAdjustmentKind[] = ["BONUS", "BONUS_REDUCTION", "ADVANCE", "DEDUCTION_LEGAL", "OTHER"];

const fill = (template: string, values: Record<string, string | number>) => template.replace(/\{(\w+)\}/g, (m, k: string) => String(values[k] ?? m));
const pad = (n: number) => String(n).padStart(2, "0");

/** The month as YYYY-MM → its first and last day (up to today for the current month). */
export function monthRange(month: string, today: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const end = `${month}-${pad(last)}`;
  return { from: `${month}-01`, to: end < today ? end : today };
}

function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * The owner's pay and venue finance for a month (BACKEND_TASKS №74): accruals per person, rates,
 * bonuses and advances, revenue from another till and the period sent to the accountant.
 */
export function CabinetPayrollPanel({ venueId }: { venueId: string }) {
  const { locale } = useLocale();
  const site = getSiteCopy(locale);
  const t = site.payroll;
  const presetNames = site.cabinet.roles.presets as Record<string, string>;
  const ids = useId();
  const today = localToday();
  const [month, setMonth] = useState(today.slice(0, 7));
  const range = useMemo(() => monthRange(month, today), [month, today]);
  const [report, setReport] = useState<PayrollReport | null>(null);
  const [rules, setRules] = useState<PayRule[]>([]);
  const [adjustments, setAdjustments] = useState<PayAdjustment[]>([]);
  const [periods, setPeriods] = useState<PayPeriod[]>([]);
  const [revenue, setRevenue] = useState<Array<{ day: string; amount_mdl: number; note: string }>>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [roles, setRoles] = useState<VenueRole[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "denied" | "failed">("loading");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const money = useMemo(() => new Intl.NumberFormat(locale === "en" ? "en-GB" : locale, { maximumFractionDigits: 2 }), [locale]);
  const mdl = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${money.format(v)} MDL`);
  const errorText = (e: unknown) => {
    const code = e instanceof ApiError ? e.code : "";
    return (t.errors as Record<string, string>)[code] ?? t.errors.generic;
  };
  const roleName = (key: string) => roles.find((r) => r.key === key)?.name || presetNames[key] || key;

  const load = useCallback(async () => {
    try {
      const [r, rl, adj, per, rev, st, ro] = await Promise.all([
        fetchPayrollReport(venueId, range),
        listPayRules(venueId),
        listPayAdjustments(venueId, range),
        listPayPeriods(venueId),
        listRevenueDays(venueId, range),
        listVenueStaff(venueId).catch(() => [] as StaffMember[]),
        listVenueRoles(venueId)
          .then((x) => x.roles)
          .catch(() => [] as VenueRole[]),
      ]);
      setReport(r);
      setRules(rl);
      setAdjustments(adj);
      setPeriods(per);
      setRevenue(rev);
      setStaff(st);
      setRoles(ro);
      setState("ready");
    } catch (e) {
      setState(e instanceof ApiError && e.status === 403 ? "denied" : "failed");
    }
  }, [venueId, range]);

  useEffect(() => {
    queueMicrotask(() => void load());
  }, [load]);

  async function act(work: () => Promise<unknown>, done?: string) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await work();
      if (done) setMessage({ tone: "ok", text: done });
      await load();
    } catch (e) {
      setMessage({ tone: "error", text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  const period = periods.find((p) => p.from <= range.from && p.to >= range.to) ?? periods.find((p) => p.from.slice(0, 7) === month);
  const closed = period && period.status !== "DRAFT";

  if (state === "loading") return <section className="owner-card pay-root" aria-busy="true" />;
  if (state === "denied") return <section className="owner-card pay-root"><p className="pay-muted">{t.errors.permission_required}</p></section>;
  if (state === "failed" || !report)
    return (
      <section className="owner-card pay-root">
        <p className="pay-muted">{t.errors.generic}</p>
        <button type="button" className="btn btn--secondary btn--sm" onClick={() => void load()}>
          ↻
        </button>
      </section>
    );

  const f = report.finance;
  const s = report.summary;

  return (
    <div className="pay-root">
      <section className="owner-card">
        <div className="owner-card-head pay-head">
          <div>
            <span className="owner-kicker">{t.kicker}</span>
            <h3>{t.title}</h3>
          </div>
          <label className="pay-month">
            <span>{t.month}</span>
            <input type="month" value={month} max={today.slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          </label>
        </div>
        <p className="pay-note">{t.note}</p>

        <div className="ov-tiles pay-tiles">
          <div className="ov-tile">
            <span>{t.tiles.gross}</span>
            <strong>{mdl(s.gross)}</strong>
          </div>
          <div className="ov-tile">
            <span>{t.tiles.cost}</span>
            <strong>{mdl(s.employer_cost)}</strong>
            <small>{fill(t.costHint, { cas: mdl(s.cas_employer) })}</small>
          </div>
          <div className="ov-tile">
            <span>{t.tiles.revenue}</span>
            <strong>{mdl(f.revenue)}</strong>
            <small>{fill(t.revenueHint, { orders: mdl(f.revenue_orders), manual: mdl(f.revenue_manual) })}</small>
          </div>
          <div className="ov-tile">
            <span>{t.tiles.laborPct}</span>
            <strong>{f.labor_pct === null ? "—" : `${Math.round(f.labor_pct * 1000) / 10}%`}</strong>
          </div>
          <div className="ov-tile">
            <span>{t.tiles.perHour}</span>
            <strong>{mdl(f.revenue_per_labor_hour)}</strong>
          </div>
          <div className="ov-tile">
            <span>{t.tiles.avgCheck}</span>
            <strong>{mdl(f.avg_check_per_guest ?? f.avg_check_per_order)}</strong>
          </div>
        </div>

        {s.unmarked_shifts > 0 && !closed && (
          <div className="pay-alert" role="status">
            <span>{fill(t.unmarked, { n: s.unmarked_shifts })}</span>
            <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => void act(async () => setMessage({ tone: "ok", text: fill(t.marked, { n: await markShiftsWorkedAsPlanned(venueId, range) }) }))}>
              {t.markPlanned}
            </button>
          </div>
        )}
        {message && (
          <p className={message.tone === "ok" ? "pay-ok" : "pay-error"} role={message.tone === "ok" ? "status" : "alert"}>
            {message.text}
          </p>
        )}

        {report.lines.length ? (
          <div className="pay-table-wrap">
            <table className="pay-table">
              <thead>
                <tr>
                  <th scope="col">{t.table.person}</th>
                  <th scope="col">{t.table.hours}</th>
                  <th scope="col">{t.table.base}</th>
                  <th scope="col">{t.table.commission}</th>
                  <th scope="col">{t.table.adjustments}</th>
                  <th scope="col">{t.table.gross}</th>
                  <th scope="col">{t.table.due}</th>
                  <th scope="col">{t.table.cost}</th>
                </tr>
              </thead>
              <tbody>
                {report.lines.map((l) => (
                  <tr key={l.staff_id}>
                    <th scope="row">
                      <span className="pay-name">{l.name}</span>
                      <small>
                        {roleName(l.role)}
                        {l.pay_type ? ` · ${t.payTypes[l.pay_type]}` : ""}
                      </small>
                      {l.warnings.map((w) => (
                        <span key={w} className="pay-warning">
                          {t.warnings[w]}
                        </span>
                      ))}
                    </th>
                    <td>{money.format(l.hours)}</td>
                    <td>{mdl(l.base)}</td>
                    <td>{l.commission ? mdl(l.commission) : "—"}</td>
                    <td>{l.bonus || l.bonus_reduction || l.other ? mdl(l.bonus - l.bonus_reduction + l.other) : "—"}</td>
                    <td>
                      <strong>{mdl(l.gross)}</strong>
                    </td>
                    <td>{mdl(l.due_before_tax)}</td>
                    <td>{mdl(l.employer_cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="pay-muted">{t.empty}</p>
        )}
      </section>

      <PeriodCard t={t} period={period} busy={busy} onOpen={() => void act(() => createPayPeriod(venueId, range))} onLock={(p, a) => void act(() => lockPayPeriod(venueId, p.id, a))} onExport={(p, kind) => void act(() => downloadPayExport(venueId, p.id, kind))} />

      <RulesCard t={t} ids={ids} rules={rules} staff={staff} roles={roles} roleName={roleName} busy={busy} mdl={mdl} today={today} onAdd={(input) => act(() => createPayRule(venueId, input))} onDelete={(id) => void act(() => deletePayRule(venueId, id))} />

      <AdjustmentsCard t={t} ids={ids} items={adjustments} staff={staff} busy={busy} closed={Boolean(closed)} mdl={mdl} range={range} onAdd={(input) => act(() => createPayAdjustment(venueId, input))} onDelete={(id) => void act(() => deletePayAdjustment(venueId, id))} />

      <RevenueCard t={t} ids={ids} days={revenue} busy={busy} closed={Boolean(closed)} mdl={mdl} range={range} onSave={(day, amount, note) => act(() => setRevenueDay(venueId, day, amount, note))} />
    </div>
  );
}

type Copy = ReturnType<typeof getSiteCopy>["payroll"];

function PeriodCard({ t, period, busy, onOpen, onLock, onExport }: { t: Copy; period?: PayPeriod; busy: boolean; onOpen: () => void; onLock: (p: PayPeriod, action: "lock" | "unlock") => void; onExport: (p: PayPeriod, kind: "accruals" | "timesheet") => void }) {
  return (
    <section className="owner-card">
      <div className="owner-card-head">
        <div>
          <h3>{t.period.title}</h3>
          {period ? <p className="pay-muted">{`${period.from} — ${period.to} · ${t.period.statuses[period.status]}`}</p> : <p className="pay-muted">{t.period.none}</p>}
        </div>
      </div>
      <div className="pay-actions">
        {!period && (
          <button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={onOpen}>
            {t.period.open}
          </button>
        )}
        {period?.status === "DRAFT" && (
          <button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={() => onLock(period, "lock")}>
            {t.period.lock}
          </button>
        )}
        {period?.status === "LOCKED" && (
          <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => onLock(period, "unlock")}>
            {t.period.unlock}
          </button>
        )}
        {period && period.status !== "DRAFT" && (
          <>
            <button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={() => onExport(period, "accruals")}>
              {t.period.accruals}
            </button>
            <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => onExport(period, "timesheet")}>
              {t.period.timesheet}
            </button>
          </>
        )}
      </div>
      {period && period.status !== "DRAFT" && <p className="pay-muted">{t.period.lockedHint}</p>}
    </section>
  );
}

function RulesCard({ t, ids, rules, staff, roles, roleName, busy, mdl, today, onAdd, onDelete }: { t: Copy; ids: string; rules: PayRule[]; staff: StaffMember[]; roles: VenueRole[]; roleName: (key: string) => string; busy: boolean; mdl: (v: number) => string; today: string; onAdd: (input: Parameters<typeof createPayRule>[1]) => Promise<void>; onDelete: (id: string) => void }) {
  const [target, setTarget] = useState("");
  const [payType, setPayType] = useState<PayType>("HOURLY");
  const [rate, setRate] = useState("");
  const [basis, setBasis] = useState<CommissionBasis>("NONE");
  const [pct, setPct] = useState("");
  const [from, setFrom] = useState(today);
  const [isRole, key] = target.startsWith("role:") ? [true, target.slice(5)] : [false, target.slice(6)];
  const who = (r: PayRule) => (r.staff_id ? (staff.find((m) => m.id === r.staff_id)?.name ?? "—") : roleName(r.role ?? ""));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    await onAdd({ ...(isRole ? { role: key } : { staff_id: key }), pay_type: payType, rate_mdl: Number(rate.replace(",", ".")) || 0, commission_basis: basis, commission_pct: Number(pct.replace(",", ".")) || 0, valid_from: from });
    setRate("");
    setPct("");
  }

  return (
    <section className="owner-card">
      <div className="owner-card-head">
        <div>
          <h3>{t.rules.title}</h3>
          <p className="pay-muted">{t.rules.hint}</p>
        </div>
      </div>
      {rules.length ? (
        <ul className="pay-list">
          {rules.map((r) => (
            <li key={r.id}>
              <span>
                <strong>{who(r)}</strong> · {r.pay_type === "NONE" ? t.payTypes.NONE : `${mdl(r.rate_mdl)} ${t.payTypes[r.pay_type]}`}
                {r.commission_basis !== "NONE" ? ` + ${r.commission_pct}% ${t.commission[r.commission_basis]}` : ""} · {t.rules.validFrom.toLowerCase()} {r.valid_from}
              </span>
              <button type="button" className="btn btn--link" disabled={busy} onClick={() => onDelete(r.id)} aria-label={`${t.rules.delete}: ${who(r)}`}>
                ✕
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="pay-muted">{t.rules.none}</p>
      )}
      <form className="pay-form" onSubmit={(e) => void submit(e)}>
        <label>
          <span>
            {t.rules.forRole} / {t.rules.forPerson}
          </span>
          <select id={`${ids}-rule-target`} value={target} onChange={(e) => setTarget(e.target.value)} required>
            <option value="" disabled>
              —
            </option>
            <optgroup label={t.rules.forRole}>
              {roles.map((r) => (
                <option key={r.key} value={`role:${r.key}`}>
                  {roleName(r.key)}
                </option>
              ))}
            </optgroup>
            <optgroup label={t.rules.forPerson}>
              {staff.map((m) => (
                <option key={m.id} value={`staff:${m.id}`}>
                  {m.name || m.email}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <label>
          <span>{t.rules.payType}</span>
          <select value={payType} onChange={(e) => setPayType(e.target.value as PayType)}>
            {PAY_TYPES.map((p) => (
              <option key={p} value={p}>
                {t.payTypes[p]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{t.rules.rate}</span>
          <input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} disabled={payType === "NONE"} />
        </label>
        <label>
          <span>{t.table.commission}</span>
          <select value={basis} onChange={(e) => setBasis(e.target.value as CommissionBasis)}>
            {BASES.map((b) => (
              <option key={b} value={b}>
                {t.commission[b]}
              </option>
            ))}
          </select>
        </label>
        {basis !== "NONE" && (
          <label>
            <span>{t.rules.pct}</span>
            <input inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} />
          </label>
        )}
        <label>
          <span>{t.rules.validFrom}</span>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} required />
        </label>
        <button type="submit" className="btn btn--primary btn--sm" disabled={busy || !target}>
          {t.rules.add}
        </button>
      </form>
      <p className="pay-muted">{t.rules.legal}</p>
    </section>
  );
}

function AdjustmentsCard({ t, ids, items, staff, busy, closed, mdl, range, onAdd, onDelete }: { t: Copy; ids: string; items: PayAdjustment[]; staff: StaffMember[]; busy: boolean; closed: boolean; mdl: (v: number) => string; range: { from: string; to: string }; onAdd: (input: Omit<PayAdjustment, "id">) => Promise<void>; onDelete: (id: string) => void }) {
  const [person, setPerson] = useState("");
  const [kind, setKind] = useState<PayAdjustmentKind>("BONUS");
  const [amount, setAmount] = useState("");
  const [day, setDay] = useState(range.to);
  const [reason, setReason] = useState("");
  const name = (id: string) => staff.find((m) => m.id === id)?.name ?? "—";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    await onAdd({ staff_id: person, kind, amount_mdl: Number(amount.replace(",", ".")) || 0, day, reason });
    setAmount("");
    setReason("");
  }

  return (
    <section className="owner-card">
      <div className="owner-card-head">
        <div>
          <h3>{t.adjustments.title}</h3>
          <p className="pay-muted">{t.adjustments.noFines}</p>
        </div>
      </div>
      {items.length ? (
        <ul className="pay-list">
          {items.map((a) => (
            <li key={a.id}>
              <span>
                {a.day} · <strong>{name(a.staff_id)}</strong> · {t.adjustments.kinds[a.kind]} {mdl(a.amount_mdl)} — {a.reason}
              </span>
              {!closed && (
                <button type="button" className="btn btn--link" disabled={busy} onClick={() => onDelete(a.id)} aria-label={`${t.adjustments.delete}: ${a.reason}`}>
                  ✕
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="pay-muted">{t.adjustments.none}</p>
      )}
      {!closed && (
        <form className="pay-form" onSubmit={(e) => void submit(e)}>
          <label>
            <span>{t.adjustments.person}</span>
            <select id={`${ids}-adj-person`} value={person} onChange={(e) => setPerson(e.target.value)} required>
              <option value="" disabled>
                —
              </option>
              {staff.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name || m.email}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>{t.adjustments.kind}</span>
            <select value={kind} onChange={(e) => setKind(e.target.value as PayAdjustmentKind)}>
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {t.adjustments.kinds[k]}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>{t.adjustments.amount}</span>
            <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
          </label>
          <label>
            <span>{t.adjustments.day}</span>
            <input type="date" value={day} min={range.from} max={range.to} onChange={(e) => setDay(e.target.value)} required />
          </label>
          <label className="pay-wide">
            <span>{t.adjustments.reason}</span>
            <input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} required />
          </label>
          <button type="submit" className="btn btn--primary btn--sm" disabled={busy || !person || reason.trim().length < 3}>
            {t.adjustments.add}
          </button>
        </form>
      )}
    </section>
  );
}

function RevenueCard({ t, ids, days, busy, closed, mdl, range, onSave }: { t: Copy; ids: string; days: Array<{ day: string; amount_mdl: number; note: string }>; busy: boolean; closed: boolean; mdl: (v: number) => string; range: { from: string; to: string }; onSave: (day: string, amount: number | null, note: string) => Promise<void> }) {
  const [day, setDay] = useState(range.to);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  return (
    <section className="owner-card">
      <div className="owner-card-head">
        <div>
          <h3>{t.revenue.title}</h3>
          <p className="pay-muted">{t.revenue.hint}</p>
        </div>
      </div>
      {days.length > 0 && (
        <ul className="pay-list">
          {days.map((d) => (
            <li key={d.day}>
              <span>
                {d.day} · <strong>{mdl(d.amount_mdl)}</strong>
                {d.note ? ` — ${d.note}` : ""}
              </span>
              {!closed && (
                <button type="button" className="btn btn--link" disabled={busy} onClick={() => void onSave(d.day, null, "")} aria-label={`${t.revenue.clear}: ${d.day}`}>
                  ✕
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!closed && (
        <form
          className="pay-form"
          onSubmit={(e) => {
            e.preventDefault();
            void onSave(day, Number(amount.replace(",", ".")) || 0, note).then(() => {
              setAmount("");
              setNote("");
            });
          }}
        >
          <label>
            <span>{t.revenue.day}</span>
            <input id={`${ids}-rev-day`} type="date" value={day} min={range.from} max={range.to} onChange={(e) => setDay(e.target.value)} required />
          </label>
          <label>
            <span>{t.revenue.amount}</span>
            <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
          </label>
          <label className="pay-wide">
            <span>{t.revenue.note}</span>
            <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button type="submit" className="btn btn--primary btn--sm" disabled={busy || !amount}>
            {t.revenue.save}
          </button>
        </form>
      )}
    </section>
  );
}
