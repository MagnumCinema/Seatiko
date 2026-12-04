"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { googleMapCoordinates } from "@/lib/google-map";
import { PanelShell } from "@/components/panel-shell";
import { StatusBadge } from "@/components/status-badge";
import { useLocale } from "@/components/locale-provider";
import { SelectMenu } from "@/components/ui/select-menu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  ApiError,
  adminCRMStatus,
  adminListApplications,
  adminListChangeRequests,
  adminListCompanies,
  adminListOrders,
  adminGetPerson,
  adminGetOrder,
  adminRefundOrder,
  adminListPeople,
  adminUpdatePerson,
  adminListAudit,
  adminListReservations,
  adminOverview,
  adminPublishApplication,
  adminReconcileCRM,
  adminReviewApplication,
  adminReviewChangeRequest,
  fetchMe,
  formatTime,
  getToken,
  listVenueActivity,
  mediaUrl,
  pickLocale,
  type AdminCompany,
  type AdminCRMStatus,
  type AdminOrderRow,
  type AdminOrderDetail,
  type AdminOverview,
  type AdminOverviewTrend,
  type AdminPerson,
  type AdminPersonCard,
  type AdminReservationRow,
  type PlatformAuditEntry,
  type ProfileChangeRequest,
  type User,
  type VenueActivity,
  type VenueApplication,
} from "@/lib/api";
import {
  applyAppFilter,
  attentionItems,
  auditFieldChanges,
  changeHasCriticalFields,
  changeText,
  crmHealth,
  filterApplications,
  filterChangeRequests,
  filterCompanies,
  filterOrdersByStatus,
  filterPeople,
  filterPlatformAudit,
  filterReservations,
  formatMoney,
  formatOrderId,
  isAdminSection,
  matchingActivityActions,
  overviewStat,
  personName,
  sortByOldestCreated,
  trendArrow,
  trendTone,
  VENUE_MODERATION_ACTIONS,
  type ActivityFeed,
  type AdminSection,
  type AppFilter,
  type ChangeStatusFilter,
  type OrderPaidFilter,
  type OrderStatusFilter,
  type OverviewPeriodPreset,
  type ReservationFilter,
  type RoleFilter,
} from "@/lib/admin-console";
import { intlLocale, VENUE_TIME_ZONE } from "@/lib/cabinet-bookings";
import { getSiteCopy } from "@/lib/site-copy";
import { apiErrorKey, apiErrorParams } from "@/lib/api-error-message";
import {
  APP_FILTER_QUEUE,
  AdminDateMenu,
  ApplicationDetailModal,
  PersonCardModal,
  OrderCardModal,
  PhotoLightbox,
  RejectPresets,
  SlaBadge,
} from "./admin-parts";
import "./admin.css";
import { usePageTitle } from "@/lib/use-document-title";

const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));

const SECTION_KEY = "fa_admin_section";

function readStoredSection(): AdminSection {
  try {
    const raw = localStorage.getItem(SECTION_KEY) ?? "";
    return isAdminSection(raw) ? raw : "overview";
  } catch {
    return "overview";
  }
}

function storeSection(id: AdminSection) {
  try {
    localStorage.setItem(SECTION_KEY, id);
  } catch {
    /* private mode */
  }
}

function initials(user: User): string {
  const first = user.first_name?.trim() ?? "";
  const last = user.last_name?.trim() ?? "";
  if (first && last) return `${first[0]}${last[0]}`.toUpperCase();
  const name = user.display_name?.trim() || user.email;
  return name.slice(0, 2).toUpperCase();
}

const displayName = (user: User) =>
  user.display_name?.trim() || `${user.first_name ?? ""} ${user.last_name ?? ""}`.trim() || user.email;

function icon(path: React.ReactNode) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {path}
    </svg>
  );
}

const ICONS: Record<AdminSection, React.ReactNode> = {
  overview: icon(
    <>
      <rect width="7" height="9" x="3" y="3" rx="1.5" />
      <rect width="7" height="5" x="14" y="3" rx="1.5" />
      <rect width="7" height="9" x="14" y="12" rx="1.5" />
      <rect width="7" height="5" x="3" y="16" rx="1.5" />
    </>,
  ),
  moderation: icon(
    <>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10" />
      <path d="m9 12 2 2 4-4" />
    </>,
  ),
  changes: icon(
    <>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </>,
  ),
  companies: icon(
    <>
      <path d="M3 21h18" />
      <path d="M5 21V7l7-4 7 4v14" />
      <path d="M9 21v-6h6v6" />
    </>,
  ),
  people: icon(
    <>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </>,
  ),
  reservations: icon(
    <>
      <rect width="18" height="18" x="3" y="4" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
      <path d="m9 16 2 2 4-4" />
    </>,
  ),
  orders: icon(
    <>
      <rect width="20" height="14" x="2" y="5" rx="2" />
      <path d="M2 10h20" />
    </>,
  ),
  activity: icon(
    <>
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l4 2" />
    </>,
  ),
  crm: icon(
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </>,
  ),
};

type AdminCopy = ReturnType<typeof getSiteCopy>["admin"];

function CheckIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

function ChangeDiff({
  changes,
  patch,
  copy,
  onPhoto,
}: {
  changes?: ProfileChangeRequest["changes"];
  patch?: ProfileChangeRequest["patch"];
  copy: AdminCopy["changes"];
  onPhoto?: (urls: string[], index: number) => void;
}) {
  const rows = (changes ?? []).filter((c) => c.field !== "photos");
  const added = patch?.add_photos ?? [];
  const removed = patch?.remove_photos ?? [];
  if (!rows.length && !added.length && !removed.length) return <span className="ad-muted">—</span>;
  return (
    <div className="ad-diff">
      {rows.map((row, index) => (
        <div key={`${row.field}-${index}`}>
          <b>{copy.fields[row.field as keyof typeof copy.fields] ?? row.field}:</b>{" "}
          <span className="ad-muted">{changeText(row.before)}</span> → {changeText(row.after)}
        </div>
      ))}
      {[
        { label: copy.addPhotos, urls: added },
        { label: copy.removePhotos, urls: removed },
      ]
        .filter((group) => group.urls.length)
        .map((group) => (
          <div key={group.label}>
            <b>{group.label}:</b>
            <div className="ad-diff-photos">
              {group.urls.map((url, index) => (
                <button
                  key={url}
                  type="button"
                  className="ad-photo-btn"
                  onClick={() => (onPhoto ? onPhoto(group.urls, index) : undefined)}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- venue photos from storage */}
                  <img src={mediaUrl(url)} alt="" loading="lazy" width={64} height={48} />
                </button>
              ))}
            </div>
          </div>
        ))}
    </div>
  );
}

function AuditDiff({
  entry,
  fieldLabels,
}: {
  entry: PlatformAuditEntry;
  fieldLabels: Record<string, string>;
}) {
  const rows = auditFieldChanges(entry.before, entry.after);
  if (!rows.length) return <span className="ad-muted">—</span>;
  return (
    <div className="ad-diff">
      {rows.map((row) => (
        <div key={row.field}>
          <b>{fieldLabels[row.field] ?? row.field}:</b>{" "}
          <span className="ad-muted">{changeText(row.before)}</span> → {changeText(row.after)}
        </div>
      ))}
    </div>
  );
}

function TrendLine({
  trend,
  copy,
  intl,
  upIsGood = true,
}: {
  trend?: AdminOverviewTrend;
  copy: { vsPrev: string; new: string; none: string };
  intl: string;
  upIsGood?: boolean;
}) {
  const tone = trendTone(trend, upIsGood);
  const arrow = trendArrow(trend);
  let text = copy.none;
  if (trend) {
    if (trend.previous === 0 && trend.value > 0) text = copy.new;
    else if (trend.delta_pct == null) text = copy.none;
    else
      text = new Intl.NumberFormat(intl, {
        style: "percent",
        maximumFractionDigits: 0,
        signDisplay: "exceptZero",
      }).format(trend.delta_pct / 100);
  }
  return (
    <p className={`ad-trend is-${tone}`}>
      {arrow && <b aria-hidden="true">{arrow}</b>}
      <span>{text}</span>
      {trend && trend.delta_pct != null && <em>{copy.vsPrev}</em>}
    </p>
  );
}

export default function AdminPage() {
  usePageTitle("admin");
  const router = useRouter();
  const { locale, t: tr } = useLocale();
  const site = getSiteCopy(locale);
  const copy = site.admin;
  const historyActions = site.cabinet.history.actions as Record<string, string>;
  const platformActions = copy.activity.actions as Record<string, string>;
  const contentRef = useRef<HTMLElement>(null);
  const intl = intlLocale(locale);

  const [user, setUser] = useState<User | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [section, setSection] = useState<AdminSection>("overview");
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [overviewPeriod, setOverviewPeriod] = useState<OverviewPeriodPreset>("7d");
  const [apps, setApps] = useState<VenueApplication[]>([]);
  const [filter, setFilter] = useState<AppFilter>(APP_FILTER_QUEUE);
  const [people, setPeople] = useState<AdminPerson[]>([]);
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("");
  const [companies, setCompanies] = useState<AdminCompany[]>([]);
  const [reservations, setReservations] = useState<AdminReservationRow[]>([]);
  const [resFilter, setResFilter] = useState<ReservationFilter>("");
  const [orders, setOrders] = useState<AdminOrderRow[]>([]);
  const [orderStatusFilter, setOrderStatusFilter] = useState<OrderStatusFilter>("");
  const [orderPaidFilter, setOrderPaidFilter] = useState<OrderPaidFilter>("");
  const [changes, setChanges] = useState<ProfileChangeRequest[]>([]);
  const [changeStatusFilter, setChangeStatusFilter] = useState<ChangeStatusFilter>("");
  const [activityFeed, setActivityFeed] = useState<ActivityFeed>("platform");
  const [activity, setActivity] = useState<VenueActivity[]>([]);
  const [audit, setAudit] = useState<PlatformAuditEntry[]>([]);
  const [activityCursor, setActivityCursor] = useState<string | undefined>();
  const [activityFrom, setActivityFrom] = useState("");
  const [activityTo, setActivityTo] = useState("");
  const [activityActor, setActivityActor] = useState("");
  const [activityVenue, setActivityVenue] = useState("");
  const [activityType, setActivityType] = useState("");
  const [crm, setCrm] = useState<AdminCRMStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [sectionLoading, setSectionLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [rejectFor, setRejectFor] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectChangeFor, setRejectChangeFor] = useState<string | null>(null);
  const [changeNote, setChangeNote] = useState("");
  const [openChangeId, setOpenChangeId] = useState<string | null>(null);
  const [openActivityId, setOpenActivityId] = useState<string | null>(null);
  const [openAuditId, setOpenAuditId] = useState<string | null>(null);
  const [detailAppId, setDetailAppId] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ urls: string[]; index: number } | null>(null);
  const [confirmChangeId, setConfirmChangeId] = useState<string | null>(null);
  const [personConfirm, setPersonConfirm] = useState<
    | { kind: "role"; person: AdminPerson; role: string }
    | { kind: "block"; person: AdminPerson; blocked: boolean }
    | null
  >(null);
  const [personCard, setPersonCard] = useState<AdminPersonCard | null>(null);
  const [personCardLoading, setPersonCardLoading] = useState(false);
  // Order card of the payments tab (BACKEND_TASKS №81).
  const [orderCard, setOrderCard] = useState<{ id: string; order: AdminOrderDetail | null; failed: boolean } | null>(null);
  const [orderBusy, setOrderBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [activityQ, setActivityQ] = useState("");
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (section !== "activity") return;
    const timer = window.setTimeout(() => setActivityQ(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [query, section]);

  useEffect(() => {
    if (!ok || error) return;
    const timer = window.setTimeout(() => setOk(null), 5000);
    return () => window.clearTimeout(timer);
  }, [ok, error]);

  const boot = useCallback(async () => {
    if (!getToken()) {
      router.replace("/login?next=/admin");
      return;
    }
    try {
      const me = await fetchMe();
      if (me.role !== "admin") {
        router.replace("/");
        return;
      }
      setUser(me);
      setLoadFailed(false);
      setSection(readStoredSection());
    } catch (value) {
      if (value instanceof ApiError && (value.status === 401 || value.status === 403)) {
        router.replace("/login?next=/admin");
        return;
      }
      setLoadFailed(true);
    }
  }, [router]);

  const loadSection = useCallback(async () => {
    setSectionLoading(true);
    setError(null);
    try {
      if (section === "overview") {
        const [stats, crmStatus] = await Promise.all([adminOverview(overviewPeriod), adminCRMStatus()]);
        setOverview(stats);
        setCrm(crmStatus);
      } else if (section === "moderation") {
        const statusParam = filter && filter !== "queue" ? filter : undefined;
        const [rows, peopleRows] = await Promise.all([
          adminListApplications(statusParam),
          adminListPeople(),
        ]);
        setApps(rows);
        setPeople(peopleRows);
      } else if (section === "companies") {
        setCompanies(await adminListCompanies());
      } else if (section === "people") {
        setPeople(await adminListPeople());
      } else if (section === "reservations") {
        setReservations(await adminListReservations());
      } else if (section === "orders") {
        setOrders(await adminListOrders());
      } else if (section === "changes") {
        const [changeRows, companyRows] = await Promise.all([
          adminListChangeRequests(),
          adminListCompanies(),
        ]);
        setChanges(changeRows);
        setCompanies(companyRows);
      } else if (section === "activity") {
        if (activityFeed === "platform") {
          const matched = matchingActivityActions(activityQ, platformActions);
          const page = await adminListAudit({
            limit: 50,
            ...(activityFrom ? { from: activityFrom } : {}),
            ...(activityTo ? { to: activityTo } : {}),
            ...(activityActor ? { actor: activityActor } : {}),
            ...(activityType ? { action: activityType } : matched.length ? { action: matched } : {}),
          });
          setAudit(filterPlatformAudit(page.audit, activityQ, platformActions));
          setActivityCursor(page.next_cursor ?? undefined);
          setActivity([]);
        } else {
          const actions = matchingActivityActions(activityQ, historyActions);
          const [page, changeRows, appRows, peopleRows, companyRows] = await Promise.all([
            listVenueActivity({
              limit: 50,
              ...(activityQ ? { q: activityQ } : {}),
              ...(actions.length && !activityType ? { actions } : {}),
              ...(activityFrom ? { from: activityFrom } : {}),
              ...(activityTo ? { to: activityTo } : {}),
              ...(activityActor ? { actor: activityActor } : {}),
              ...(activityVenue ? { venue_id: activityVenue } : {}),
              ...(activityType ? { type: activityType } : {}),
            }),
            adminListChangeRequests(),
            adminListApplications(),
            adminListPeople(),
            adminListCompanies(),
          ]);
          setActivity(page.activity);
          setActivityCursor(page.next_cursor);
          setAudit([]);
          setChanges(changeRows);
          setApps(appRows);
          setPeople(peopleRows);
          setCompanies(companyRows);
        }
      } else if (section === "crm") {
        setCrm(await adminCRMStatus());
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.code : copy.errors.load);
    } finally {
      setSectionLoading(false);
    }
  }, [
    section,
    filter,
    copy.errors.load,
    overviewPeriod,
    activityFeed,
    activityQ,
    historyActions,
    platformActions,
    activityFrom,
    activityTo,
    activityActor,
    activityVenue,
    activityType,
  ]);

  useEffect(() => {
    const t = window.setTimeout(() => void boot(), 0);
    return () => window.clearTimeout(t);
  }, [boot]);

  useEffect(() => {
    if (!user) return;
    const t = window.setTimeout(() => void loadSection(), 0);
    return () => window.clearTimeout(t);
  }, [user, loadSection]);

  useEffect(() => {
    if (!user || (section !== "overview" && section !== "crm")) return;
    let active = true;
    const timer = window.setInterval(() => {
      adminCRMStatus()
        .then((status) => {
          if (active) setCrm(status);
        })
        .catch(() => {});
    }, 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [user, section]);

  async function run(action: () => Promise<void>, success: string) {
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      await action();
      setOk(success);
      await loadSection();
      if (section !== "overview") {
        adminOverview(overviewPeriod)
          .then(setOverview)
          .catch(() => {});
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.code : copy.errors.action);
    } finally {
      setBusy(false);
    }
  }

  /** Platform role / block of one person (PATCH /admin/people/:id); the row updates in place. */
  async function updatePerson(person: AdminPerson, patch: { role?: string; blocked?: boolean }) {
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      const updated = await adminUpdatePerson(person.id, patch);
      setPeople((current) => current.map((p) => (p.id === updated.id ? { ...p, ...updated } : p)));
      if (personCard?.person.id === updated.id) {
        setPersonCard((current) => (current ? { ...current, person: { ...current.person, ...updated } } : current));
      }
      setOk(tr("admin.people.saved", { name: personName(updated) }));
      setPersonConfirm(null);
    } catch (e) {
      setError(tr(apiErrorKey(e), apiErrorParams(e)));
    } finally {
      setBusy(false);
    }
  }

  async function openPersonCard(person: AdminPerson) {
    setPersonCardLoading(true);
    setError(null);
    try {
      setPersonCard(await adminGetPerson(person.id));
    } catch (e) {
      setError(tr(apiErrorKey(e), apiErrorParams(e)));
    } finally {
      setPersonCardLoading(false);
    }
  }

  async function openOrderCard(id: string) {
    setOrderCard({ id, order: null, failed: false });
    try {
      const order = await adminGetOrder(id);
      setOrderCard((current) => (current?.id === id ? { id, order, failed: false } : current));
    } catch {
      setOrderCard((current) => (current?.id === id ? { id, order: null, failed: true } : current));
    }
  }

  async function refundOrder(input: { amount?: number; reason: string }) {
    if (!orderCard?.order) return;
    const id = orderCard.id;
    setOrderBusy(true);
    setError(null);
    try {
      // One key per attempt from this card: a retried request returns the same refund.
      const key = `refund-${id}-${Date.now()}`;
      await adminRefundOrder(id, { ...input, idempotency_key: key });
      setOrderCard({ id, order: await adminGetOrder(id), failed: false });
      setOk(copy.orders.refundDone);
    } catch (e) {
      setError(e instanceof ApiError && e.code === "provider_unavailable" ? copy.orders.refundVenue : copy.orders.refundFailed);
    } finally {
      setOrderBusy(false);
    }
  }

  function go(id: AdminSection, nextQuery = "") {
    setSection(id);
    storeSection(id);
    setQuery(nextQuery);
    setActivityQ("");
    setOk(null);
    setError(null);
    setRejectFor(null);
    setRejectChangeFor(null);
    setDetailAppId(null);
    setConfirmChangeId(null);
    setPersonConfirm(null);
    setPersonCard(null);
    if (typeof window !== "undefined" && window.matchMedia("(max-width: 960px)").matches) {
      window.requestAnimationFrame(() => contentRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  }

  async function approveChange(id: string) {
    await run(() => adminReviewChangeRequest(id, "APPROVED").then(() => undefined), copy.changes.approved);
    setConfirmChangeId(null);
  }

  function requestApproveChange(row: ProfileChangeRequest) {
    if (changeHasCriticalFields(row)) {
      setConfirmChangeId(row.id);
      return;
    }
    void approveChange(row.id);
  }

  async function reconcile() {
    await run(async () => {
      try {
        await adminReconcileCRM();
      } finally {
        setCrm(await adminCRMStatus());
      }
    }, copy.crmCard.synced);
  }

  async function loadMoreActivity() {
    if (!activityCursor || busy) return;
    setBusy(true);
    try {
      if (activityFeed === "platform") {
        const matched = matchingActivityActions(activityQ, platformActions);
        const page = await adminListAudit({
          limit: 50,
          cursor: activityCursor,
          ...(activityFrom ? { from: activityFrom } : {}),
          ...(activityTo ? { to: activityTo } : {}),
          ...(activityActor ? { actor: activityActor } : {}),
          ...(activityType ? { action: activityType } : matched.length ? { action: matched } : {}),
        });
        setAudit((prev) => [...prev, ...filterPlatformAudit(page.audit, activityQ, platformActions)]);
        setActivityCursor(page.next_cursor ?? undefined);
      } else {
        const actions = matchingActivityActions(activityQ, historyActions);
        const page = await listVenueActivity({
          limit: 50,
          cursor: activityCursor,
          ...(activityQ ? { q: activityQ } : {}),
          ...(actions.length && !activityType ? { actions } : {}),
          ...(activityFrom ? { from: activityFrom } : {}),
          ...(activityTo ? { to: activityTo } : {}),
          ...(activityActor ? { actor: activityActor } : {}),
          ...(activityVenue ? { venue_id: activityVenue } : {}),
          ...(activityType ? { type: activityType } : {}),
        });
        setActivity((prev) => [...prev, ...page.activity]);
        setActivityCursor(page.next_cursor);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.code : copy.errors.load);
    } finally {
      setBusy(false);
    }
  }

  const nameOf = useCallback(
    (value: { name?: Parameters<typeof pickLocale>[0] } | { venue_name: Parameters<typeof pickLocale>[0] }) => {
      if ("venue_name" in value) return pickLocale(value.venue_name, locale) || pickLocale(value.venue_name, "ru");
      return pickLocale(value.name!, locale) || pickLocale(value.name!, "ru");
    },
    [locale],
  );

  const peopleById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const appsById = useMemo(() => new Map(apps.map((a) => [a.id, a])), [apps]);
  const ownerNameOf = useCallback(
    (a: VenueApplication) => {
      const owner = peopleById.get(a.owner_user_id);
      return owner ? personName(owner) : "";
    },
    [peopleById],
  );
  const filteredPeople = useMemo(() => filterPeople(people, query, roleFilter), [people, query, roleFilter]);
  const filteredCompanies = useMemo(
    () => filterCompanies(companies, query, (c) => nameOf(c)),
    [companies, query, nameOf],
  );
  const filteredReservations = useMemo(
    () => filterReservations(reservations, query, resFilter, now, (r) => nameOf(r)),
    [reservations, query, resFilter, now, nameOf],
  );
  const filteredOrders = useMemo(
    () => filterOrdersByStatus(orders, query, (o) => nameOf(o), orderStatusFilter, orderPaidFilter),
    [orders, query, nameOf, orderStatusFilter, orderPaidFilter],
  );
  const filteredApps = useMemo(
    () =>
      sortByOldestCreated(
        filterApplications(applyAppFilter(apps, filter), query, (a) => nameOf(a), ownerNameOf),
      ),
    [apps, filter, query, nameOf, ownerNameOf],
  );
  const filteredChanges = useMemo(
    () =>
      sortByOldestCreated(
        filterChangeRequests(changes, query, changeStatusFilter, (c) =>
          c.application_name ? nameOf({ name: c.application_name }) : c.application_id,
        ),
      ),
    [changes, query, changeStatusFilter, nameOf],
  );
  const detailApp = detailAppId ? appsById.get(detailAppId) ?? null : null;
  const attention = useMemo(() => attentionItems(overview, crm), [overview, crm]);
  const health = crmHealth(crm);

  const navBadges: Partial<Record<AdminSection, number>> = {
    moderation: overview?.applications_pending || 0,
    changes: overview?.change_requests_open || 0,
  };

  const appFilterOptions = [
    { value: "queue", label: copy.filters.queue },
    { value: "", label: copy.filters.all },
    { value: "SUBMITTED", label: copy.filters.submitted },
    { value: "UNDER_REVIEW", label: copy.filters.underReview },
    { value: "APPROVED", label: copy.filters.approved },
    { value: "REJECTED", label: copy.filters.rejected },
    { value: "PUBLISHED", label: copy.filters.published },
  ];
  const changeFilterOptions = [
    { value: "", label: copy.filters.all },
    { value: "PENDING", label: copy.filters.pending },
    { value: "APPROVED", label: copy.filters.approved },
    { value: "REJECTED", label: copy.filters.rejected },
  ];
  const orderStatusOptions = [
    { value: "", label: copy.filters.all },
    { value: "PAID", label: copy.statuses.PAID },
    { value: "PREPARING", label: copy.statuses.PREPARING },
    { value: "READY", label: copy.statuses.READY },
    { value: "SERVED", label: copy.statuses.SERVED },
    { value: "CANCELLED", label: copy.statuses.CANCELLED },
  ];
  const orderPaidOptions = [
    { value: "", label: copy.filters.all },
    { value: "paid", label: copy.filters.paid },
    { value: "unpaid", label: copy.filters.unpaid },
  ];
  const roleOptions = [
    { value: "", label: copy.filters.all },
    { value: "guest", label: copy.filters.roleGuest },
    { value: "restaurant", label: copy.filters.roleRestaurant },
    { value: "staff", label: copy.filters.roleStaff },
    { value: "admin", label: copy.filters.roleAdmin },
  ];
  const resOptions = [
    { value: "", label: copy.filters.all },
    { value: "active", label: copy.filters.active },
    { value: "upcoming", label: copy.filters.upcoming },
    { value: "past", label: copy.filters.past },
  ];
  const activityActorOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of activity) {
      if (entry.actor.user_id) map.set(entry.actor.user_id, entry.actor.name || entry.actor.user_id.slice(0, 8));
    }
    for (const entry of audit) {
      if (entry.actor_user_id) {
        map.set(entry.actor_user_id, entry.actor_name || entry.actor_email || entry.actor_user_id.slice(0, 8));
      }
    }
    for (const person of people) map.set(person.id, personName(person));
    return [
      { value: "", label: copy.activity.allActors },
      ...[...map.entries()]
        .sort((a, b) => a[1].localeCompare(b[1], intl))
        .map(([value, label]) => ({ value, label })),
    ];
  }, [activity, audit, people, copy.activity.allActors, intl]);
  const activityVenueOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const company of companies) {
      map.set(company.application_id, nameOf(company));
      // published venues are keyed by application in admin companies; activity may use venue_id
    }
    for (const app of apps) {
      map.set(app.id, nameOf(app));
      if (app.venue_id) map.set(app.venue_id, nameOf(app));
    }
    for (const entry of activity) {
      if (entry.venue_id && entry.target_label) map.set(entry.venue_id, entry.target_label);
    }
    return [
      { value: "", label: copy.activity.allVenues },
      ...[...map.entries()]
        .sort((a, b) => a[1].localeCompare(b[1], intl))
        .map(([value, label]) => ({ value, label })),
    ];
  }, [companies, apps, activity, nameOf, copy.activity.allVenues, intl]);
  const activityTypeOptions = useMemo(() => {
    if (activityFeed === "platform") {
      const codes = new Set<string>(Object.keys(platformActions));
      for (const entry of audit) codes.add(entry.action);
      return [
        { value: "", label: copy.activity.allTypes },
        ...[...codes]
          .sort((a, b) => (platformActions[a] ?? a).localeCompare(platformActions[b] ?? b, intl))
          .map((value) => ({ value, label: platformActions[value] ?? value })),
      ];
    }
    const codes = new Set<string>(Object.keys(historyActions));
    for (const entry of activity) codes.add(entry.action);
    return [
      { value: "", label: copy.activity.allTypes },
      ...[...codes]
        .sort((a, b) => (historyActions[a] ?? a).localeCompare(historyActions[b] ?? b, intl))
        .map((value) => ({ value, label: historyActions[value] ?? value })),
    ];
  }, [activityFeed, activity, audit, historyActions, platformActions, copy.activity.allTypes, intl]);
  const periodOptions = [
    { value: "7d", label: copy.period.d7 },
    { value: "30d", label: copy.period.d30 },
    { value: "90d", label: copy.period.d90 },
  ];
  const feedOptions = [
    { value: "platform", label: copy.activity.feedPlatform },
    { value: "venues", label: copy.activity.feedVenues },
  ];

  const roleLabel = (role: string) => copy.roles[role as keyof typeof copy.roles] ?? role;
  const formatWhen = (iso: string) =>
    new Date(iso).toLocaleString(intl, { timeZone: VENUE_TIME_ZONE, dateStyle: "short", timeStyle: "short" });

  if (!user) {
    if (loadFailed) {
      return (
        <div className="panel-page owner-loading owner-load-failed" role="alert">
          <strong>{copy.loadFailed}</strong>
          <p>{copy.loadFailedHint}</p>
          <button
            type="button"
            className="btn btn--primary btn--md"
            onClick={() => {
              setLoadFailed(false);
              void boot();
            }}
          >
            {copy.retry}
          </button>
        </div>
      );
    }
    return (
      <div className="panel-page owner-loading" role="status" aria-live="polite">
        <span />
        <p>{copy.loading}</p>
      </div>
    );
  }

  const showSearch =
    section === "companies" ||
    section === "people" ||
    section === "reservations" ||
    section === "orders" ||
    section === "activity" ||
    section === "moderation" ||
    section === "changes";
  const searchPlaceholder =
    section === "activity"
      ? copy.activity.search
      : section === "moderation"
        ? copy.moderation.search
        : section === "changes"
          ? copy.changes.search
          : section === "orders"
            ? copy.orders.search
            : copy.search;
  const cuisineLabels = site.catalog.cuisines as Record<string, string>;

  return (
    <PanelShell title={copy.title} subtitle={copy.subtitle} email={user.email}>
      <div className="owner-dashboard ad-dashboard">
        <aside className="owner-sidebar" aria-label={copy.title}>
          <div className="owner-person">
            <span className="owner-avatar">{initials(user)}</span>
            <div className="owner-person-info">
              <strong title={displayName(user)}>{displayName(user)}</strong>
              <span className="owner-role-badge">
                <i className="owner-role-dot" aria-hidden="true" />
                {copy.roleAdmin}
              </span>
            </div>
          </div>

          <nav className="owner-nav" role="tablist" aria-label={copy.title}>
            {(Object.keys(ICONS) as AdminSection[]).map((id) => (
              <button
                key={id}
                id={`tab-${id}`}
                type="button"
                role="tab"
                aria-selected={section === id}
                aria-controls={`tabpanel-${id}`}
                className={section === id ? "active" : ""}
                onClick={() => go(id)}
              >
                <span className="owner-nav-icon">{ICONS[id]}</span>
                <span>{copy.nav[id]}</span>
                {!!navBadges[id] && <b>{navBadges[id]}</b>}
              </button>
            ))}
          </nav>

          <div className="owner-support">
            <span>{copy.support}</span>
            <p>{copy.supportText}</p>
            <a href="mailto:partners@seatiko.md">{copy.contactSupport}</a>
            <div className="ad-stack" style={{ marginTop: 12, gap: 8 }}>
              <a href={crm?.crm_url || "/crm"} target="_blank" rel="noreferrer">
                {copy.crm.external}
              </a>
              <a href="/api/docs" target="_blank" rel="noreferrer">
                {copy.crm.swagger}
              </a>
            </div>
          </div>
        </aside>

        <main
          ref={contentRef}
          className="owner-content"
          id={`tabpanel-${section}`}
          role="tabpanel"
          aria-labelledby={`tab-${section}`}
        >
          {(error || ok) && (
            <div className={`owner-notice ${error ? "error" : "success"}`} role={error ? "alert" : "status"} aria-live="polite">
              <span>{error ? "!" : <CheckIcon />}</span>
              <p>{error || ok}</p>
              <button
                type="button"
                className="btn btn--ghost btn--sm btn--icon"
                aria-label={copy.close}
                onClick={() => {
                  setError(null);
                  setOk(null);
                }}
              >
                ×
              </button>
            </div>
          )}

          <div className="owner-section-head ad-section-head">
            <div className="ad-section-head-top">
              <div className="ad-section-head-titles">
                <p className="owner-kicker">{copy.kicker[section]}</p>
                <h2>{copy.heading[section]}</h2>
              </div>
              <div className="ad-toolbar-actions">
                {showSearch && (
                  <label className="ad-search-field">
                    <svg className="ad-search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                      <circle cx="11" cy="11" r="7" />
                      <path d="m20 20-3.5-3.5" />
                    </svg>
                    <input
                      type="search"
                      className="ad-search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={searchPlaceholder}
                      aria-label={searchPlaceholder}
                    />
                    {query ? (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm btn--icon ad-search-clear"
                        aria-label={copy.clearSearch}
                        onClick={() => setQuery("")}
                      >
                        ×
                      </button>
                    ) : null}
                  </label>
                )}
                <button type="button" className="btn btn--secondary btn--md ad-toolbar-refresh" disabled={busy || sectionLoading} onClick={() => void loadSection()}>
                  {sectionLoading ? copy.refreshing : copy.refresh}
                </button>
              </div>
            </div>
            <p className="ad-muted ad-section-desc">{copy.desc[section]}</p>
          </div>

          <div className="ad-stack">
            {section === "overview" && overview && (
              <>
                <div className="ad-toolbar ad-toolbar--filters">
                  <label className="ad-filter-field">
                    <span className="ad-filter-label">{copy.period.label}</span>
                    <SelectMenu
                      value={overviewPeriod}
                      onChange={(value) => setOverviewPeriod(value as OverviewPeriodPreset)}
                      options={periodOptions}
                      ariaLabel={copy.period.label}
                      size="compact"
                    />
                  </label>
                </div>
                <div className="ad-stat-grid">
                  {(() => {
                    const revenue = overviewStat(overview, "revenue_paid_mdl", overview.revenue_paid_mdl);
                    const bookings = overviewStat(overview, "reservations", overview.reservations_active);
                    const venues = overviewStat(overview, "venues_published", overview.venues_published);
                    const peopleStat = overviewStat(overview, "new_users", overview.users_total);
                    const ordersStat = overviewStat(overview, "orders", overview.orders_total);
                    const submitted = overviewStat(overview, "applications_submitted", overview.applications_pending);
                    const periodMode = Boolean(overview.figures);
                    return (
                      <>
                        <article className="ad-stat">
                          <span>{copy.stats.revenue}</span>
                          <strong>{formatMoney(revenue.value, intl)}</strong>
                          <small>{periodMode ? copy.stats.revenuePeriodHint : copy.stats.revenueHint}</small>
                          <TrendLine trend={revenue.trend} copy={copy.trends} intl={intl} />
                        </article>
                        <article className="ad-stat">
                          <span>{periodMode ? copy.stats.reservationsPeriod : copy.stats.reservations}</span>
                          <strong>{bookings.value}</strong>
                          <small>
                            {periodMode
                              ? copy.stats.reservationsPeriodHint
                              : fill(copy.stats.reservationsOf, { n: overview.reservations_total })}
                          </small>
                          <TrendLine trend={bookings.trend} copy={copy.trends} intl={intl} />
                        </article>
                        <article className="ad-stat">
                          <span>{copy.stats.venues}</span>
                          <strong>{venues.value}</strong>
                          <small>{periodMode ? copy.stats.venuesPeriodHint : copy.stats.venuesHint}</small>
                          <TrendLine trend={venues.trend} copy={copy.trends} intl={intl} />
                        </article>
                        <article className="ad-stat">
                          <span>{periodMode ? copy.stats.submitted : copy.stats.moderation}</span>
                          <strong>{periodMode ? submitted.value : overview.applications_pending}</strong>
                          <small>{periodMode ? copy.stats.submittedHint : copy.stats.moderationHint}</small>
                          {periodMode ? (
                            <TrendLine trend={submitted.trend} copy={copy.trends} intl={intl} />
                          ) : (
                            <TrendLine copy={copy.trends} intl={intl} />
                          )}
                        </article>
                        <article className="ad-stat">
                          <span>{periodMode ? copy.stats.peoplePeriod : copy.stats.people}</span>
                          <strong>{peopleStat.value}</strong>
                          <small>
                            {periodMode
                              ? copy.stats.peoplePeriodHint
                              : fill(copy.stats.peopleHint, {
                                  guests: overview.guests_total,
                                  owners: overview.owners_total,
                                  staff: overview.staff_total,
                                })}
                          </small>
                          <TrendLine trend={peopleStat.trend} copy={copy.trends} intl={intl} />
                        </article>
                        <article className="ad-stat">
                          <span>{copy.stats.orders}</span>
                          <strong>{ordersStat.value}</strong>
                          <small>
                            {fill(periodMode ? copy.stats.ordersPeriodHint : copy.stats.ordersHint, {
                              n: overview.figures?.orders_paid ?? overview.orders_paid,
                            })}
                          </small>
                          <TrendLine trend={ordersStat.trend} copy={copy.trends} intl={intl} />
                        </article>
                        <article className="ad-stat">
                          <span>{copy.stats.changes}</span>
                          <strong>{overview.change_requests_open}</strong>
                          <small>{copy.stats.changesHint}</small>
                          <TrendLine copy={copy.trends} intl={intl} />
                        </article>
                      </>
                    );
                  })()}
                </div>

                <div className="ad-attention">
                  <h3>{copy.attention.title}</h3>
                  {attention.length === 0 ? (
                    <p className="ad-muted" style={{ margin: 0 }}>
                      {copy.attention.clear}
                    </p>
                  ) : (
                    <div className="ad-attention-list">
                      {attention.map((item) => (
                        <button key={item.id} type="button" data-kind={item.kind} onClick={() => go(item.section)}>
                          <b>{item.count}</b>
                          <span>
                            {item.kind === "moderation"
                              ? copy.attention.moderation
                              : item.kind === "changes"
                                ? copy.attention.changes
                                : copy.attention.crm}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="ad-card">
                  <div>
                    <h3>{copy.crmCard.title}</h3>
                    <p>
                      {copy.crmStatus[health]}
                      {crm?.last_success_at ? ` · ${fill(copy.crmCard.lastSuccess, { time: formatWhen(crm.last_success_at) })}` : ""}
                    </p>
                    {crm?.last_error && <p className="ad-bad">{crm.last_error}</p>}
                  </div>
                  <div className="ad-card-actions">
                    <a className="btn btn--primary btn--md" href={crm?.crm_url || "/crm"} target="_blank" rel="noreferrer">
                      {copy.crmCard.open}
                    </a>
                    <button
                      type="button"
                      className="btn btn--secondary btn--md"
                      disabled={busy || !crm?.enabled || crm.running}
                      onClick={() => void reconcile()}
                    >
                      {copy.crmCard.sync}
                    </button>
                  </div>
                </div>
              </>
            )}

            {section === "moderation" && (
              <>
                <p className="ad-queue-hint">{copy.moderation.queueHint}</p>
                <div className="ad-toolbar ad-toolbar--filters">
                  <label className="ad-filter-field">
                    <span className="ad-filter-label">{copy.moderation.status}</span>
                    <SelectMenu
                      value={filter}
                      onChange={(value) => setFilter(value as AppFilter)}
                      options={appFilterOptions}
                      ariaLabel={copy.heading.moderation}
                      size="compact"
                    />
                  </label>
                </div>
                <div className="ad-table-wrap">
                  <table className="ad-table">
                    <thead>
                      <tr>
                        <th>{copy.moderation.venue}</th>
                        <th>{copy.moderation.status}</th>
                        <th>{copy.moderation.contacts}</th>
                        <th>{copy.moderation.photos}</th>
                        <th>{copy.moderation.actions}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredApps.map((a) => (
                        <tr key={a.id}>
                          <td>
                            <strong>{nameOf(a) || "—"}</strong>
                            {ownerNameOf(a) && <div className="ad-muted">{ownerNameOf(a)}</div>}
                            <div className="ad-muted">{pickLocale(a.address, locale) || pickLocale(a.address, "ru")}</div>
                            {(a.status === "SUBMITTED" || a.status === "UNDER_REVIEW") && (
                              <div className="ad-meta-row">
                                <SlaBadge
                                  iso={a.submitted_at || a.created_at}
                                  now={now}
                                  copy={copy.moderation}
                                />
                              </div>
                            )}
                            {a.lat && a.lng ? (
                              <a href={googleMapCoordinates({ lat: a.lat, lng: a.lng })} target="_blank" rel="noreferrer">
                                {copy.moderation.mapCheck}
                              </a>
                            ) : null}
                            {a.reject_reason && <div className="ad-bad">{a.reject_reason}</div>}
                          </td>
                          <td>
                            <StatusBadge status={a.status} />
                          </td>
                          <td className="ad-muted">
                            {a.phone}
                            <br />
                            {a.email}
                          </td>
                          <td>
                            <div className="ad-photos">
                              {a.photo_urls?.slice(0, 3).map((url, index) => (
                                <button
                                  key={url}
                                  type="button"
                                  className="ad-photo-btn"
                                  onClick={() => setLightbox({ urls: a.photo_urls ?? [], index })}
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element -- venue photos from storage */}
                                  <img src={mediaUrl(url)} alt="" />
                                </button>
                              ))}
                            </div>
                          </td>
                          <td>
                            <div className="ad-row-actions">
                              <button
                                type="button"
                                className="btn btn--secondary btn--sm"
                                onClick={() => setDetailAppId(a.id)}
                              >
                                {copy.moderation.open}
                              </button>
                              {a.status === "SUBMITTED" && (
                                <button
                                  type="button"
                                  className="btn btn--secondary btn--sm"
                                  disabled={busy}
                                  onClick={() =>
                                    void run(
                                      () => adminReviewApplication(a.id, { status: "UNDER_REVIEW" }).then(() => undefined),
                                      copy.moderation.taken,
                                    )
                                  }
                                >
                                  {copy.moderation.take}
                                </button>
                              )}
                              {(a.status === "SUBMITTED" || a.status === "UNDER_REVIEW") && (
                                <>
                                  <button
                                    type="button"
                                    className="btn btn--primary btn--sm"
                                    disabled={busy}
                                    onClick={() =>
                                      void run(
                                        () => adminReviewApplication(a.id, { status: "APPROVED" }).then(() => undefined),
                                        copy.moderation.approved,
                                      )
                                    }
                                  >
                                    {copy.moderation.approve}
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn--danger-outline btn--sm"
                                    disabled={busy}
                                    onClick={() => {
                                      setRejectFor(a.id);
                                      setRejectReason("");
                                    }}
                                  >
                                    {copy.moderation.reject}
                                  </button>
                                </>
                              )}
                              {a.status === "APPROVED" && (
                                <button
                                  type="button"
                                  className="btn btn--primary btn--sm"
                                  disabled={busy}
                                  onClick={() =>
                                    void run(() => adminPublishApplication(a.id).then(() => undefined), copy.moderation.published)
                                  }
                                >
                                  {copy.moderation.publish}
                                </button>
                              )}
                            </div>
                            {rejectFor === a.id && (
                              <div className="ad-reject">
                                <RejectPresets
                                  presets={copy.moderation.rejectPresets}
                                  onPick={(value) => setRejectReason(value)}
                                />
                                <textarea
                                  value={rejectReason}
                                  onChange={(e) => setRejectReason(e.target.value)}
                                  placeholder={copy.moderation.rejectReason}
                                />
                                <button
                                  type="button"
                                  className="btn btn--danger btn--sm"
                                  disabled={busy || rejectReason.trim().length < 3}
                                  onClick={() =>
                                    void run(async () => {
                                      await adminReviewApplication(a.id, {
                                        status: "REJECTED",
                                        reject_reason: rejectReason.trim(),
                                      });
                                      setRejectFor(null);
                                      setRejectReason("");
                                    }, copy.moderation.rejected)
                                  }
                                >
                                  {copy.moderation.confirmReject}
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {filteredApps.length === 0 && (
                    <div className="ad-empty">
                      <strong>{query.trim() ? copy.moderation.emptySearchTitle : copy.moderation.emptyTitle}</strong>
                      {query.trim() ? copy.moderation.emptySearchHint : copy.moderation.emptyHint}
                    </div>
                  )}
                </div>
              </>
            )}

            {section === "companies" && (
              <div className="ad-table-wrap">
                <p className="ad-note">{copy.companies.note}</p>
                <table className="ad-table">
                  <thead>
                    <tr>
                      <th>{copy.companies.name}</th>
                      <th>{copy.companies.status}</th>
                      <th>{copy.companies.owner}</th>
                      <th>{copy.companies.check}</th>
                      <th>{copy.companies.crm}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCompanies.map((c) => (
                      <tr key={c.application_id}>
                        <td>
                          <strong>{nameOf(c)}</strong>
                          <div className="ad-muted">{c.cuisine?.join(", ")}</div>
                        </td>
                        <td>
                          <StatusBadge status={c.status} />
                        </td>
                        <td className="ad-muted">
                          {c.owner_name}
                          <br />
                          {c.owner_email}
                        </td>
                        <td>{c.average_check ? formatMoney(c.average_check, intl) : "—"}</td>
                        <td>
                          <span className="ad-pill">{c.crm_object}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {filteredCompanies.length === 0 && (
                  <div className="ad-empty">
                    <strong>{copy.companies.emptyTitle}</strong>
                    {copy.companies.emptyHint}
                  </div>
                )}
              </div>
            )}

            {section === "people" && (
              <>
                <div className="ad-toolbar">
                  <SelectMenu
                    value={roleFilter}
                    onChange={(value) => setRoleFilter(value as RoleFilter)}
                    options={roleOptions}
                    ariaLabel={copy.people.role}
                    size="compact"
                  />
                </div>
                <div className="ad-table-wrap">
                  <p className="ad-note">{copy.people.note}</p>
                  <table className="ad-table ad-table--people">
                    <thead>
                      <tr>
                        <th>{copy.people.name}</th>
                        <th>{copy.people.email}</th>
                        <th>{copy.people.role}</th>
                        <th>{tr("admin.people.access")}</th>
                        <th>{copy.people.phone}</th>
                        <th>{copy.people.crm}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredPeople.map((p) => (
                        <tr key={p.id}>
                          <td>
                            <button
                              type="button"
                              className="ad-link ad-person-open"
                              disabled={busy || personCardLoading}
                              onClick={() => void openPersonCard(p)}
                            >
                              <strong>{personName(p)}</strong>
                            </button>
                          </td>
                          <td>{p.email}</td>
                          <td>
                            {p.id === user?.id || p.deleted_at ? (
                              <span className={`ad-pill${p.role === "admin" ? " is-role-admin" : ""}`}>{roleLabel(p.role)}</span>
                            ) : (
                              <SelectMenu
                                value={p.role}
                                onChange={(value) => {
                                  if (value !== p.role) setPersonConfirm({ kind: "role", person: p, role: value });
                                }}
                                options={roleOptions.filter((o) => o.value)}
                                ariaLabel={`${tr("admin.people.role_change")}: ${personName(p)}`}
                                size="compact"
                                fullWidth={false}
                                disabled={busy}
                              />
                            )}
                          </td>
                          <td>
                            {p.id === user?.id || p.deleted_at ? (
                              <span className="ad-muted">—</span>
                            ) : (
                              <div className="ad-access">
                                {p.blocked && <span className="ad-pill is-blocked">{tr("admin.people.blocked")}</span>}
                                <button
                                  type="button"
                                  className="btn btn--secondary btn--sm ad-access-btn"
                                  disabled={busy}
                                  onClick={() => setPersonConfirm({ kind: "block", person: p, blocked: !p.blocked })}
                                >
                                  {p.blocked ? tr("admin.people.unblock") : tr("admin.people.block")}
                                </button>
                              </div>
                            )}
                          </td>
                          <td className="ad-muted">{p.phone || "—"}</td>
                          <td>
                            <span className="ad-pill">{p.crm_object}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {filteredPeople.length === 0 && (
                    <div className="ad-empty">
                      <strong>{copy.people.emptyTitle}</strong>
                      {copy.people.emptyHint}
                    </div>
                  )}
                </div>
              </>
            )}

            {section === "reservations" && (
              <>
                <div className="ad-toolbar">
                  <SelectMenu
                    value={resFilter}
                    onChange={(value) => setResFilter(value as ReservationFilter)}
                    options={resOptions}
                    ariaLabel={copy.heading.reservations}
                    size="compact"
                  />
                </div>
                <div className="ad-table-wrap">
                  <p className="ad-note">{copy.reservations.note}</p>
                  <table className="ad-table">
                    <thead>
                      <tr>
                        <th>{copy.reservations.when}</th>
                        <th>{copy.reservations.venue}</th>
                        <th>{copy.reservations.guest}</th>
                        <th>{copy.reservations.status}</th>
                        <th>{copy.reservations.crm}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredReservations.map((r) => (
                        <tr key={r.id}>
                          <td>
                            <strong>{formatWhen(r.reserved_for)}</strong>
                            <div className="ad-muted">
                              {r.source || "WEB"} · {formatTime(r.created_at)}
                            </div>
                          </td>
                          <td>
                            {nameOf(r)}
                            <div className="ad-muted">
                              {fill(copy.reservations.tableGuests, { n: r.table_number || "—", guests: r.guests })}
                            </div>
                          </td>
                          <td className="ad-muted">
                            {r.guest_name}
                            <br />
                            {r.guest_email}
                          </td>
                          <td>
                            <StatusBadge status={r.status} />
                          </td>
                          <td>
                            <span className="ad-pill">{r.crm_object}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {filteredReservations.length === 0 && (
                    <div className="ad-empty">
                      <strong>{copy.reservations.emptyTitle}</strong>
                      {copy.reservations.emptyHint}
                    </div>
                  )}
                </div>
              </>
            )}

            {section === "orders" && (
              <>
                <div className="ad-toolbar ad-toolbar--filters">
                  <label className="ad-filter-field">
                    <span className="ad-filter-label">{copy.orders.filterStatus}</span>
                    <SelectMenu
                      value={orderStatusFilter}
                      onChange={(value) => setOrderStatusFilter(value as OrderStatusFilter)}
                      options={orderStatusOptions}
                      ariaLabel={copy.orders.filterStatus}
                      size="compact"
                    />
                  </label>
                  <label className="ad-filter-field">
                    <span className="ad-filter-label">{copy.orders.filterPaid}</span>
                    <SelectMenu
                      value={orderPaidFilter}
                      onChange={(value) => setOrderPaidFilter(value as OrderPaidFilter)}
                      options={orderPaidOptions}
                      ariaLabel={copy.orders.filterPaid}
                      size="compact"
                    />
                  </label>
                </div>
              <div className="ad-table-wrap">
                <table className="ad-table">
                  <thead>
                    <tr>
                      <th>{copy.orders.order}</th>
                      <th>{copy.orders.venue}</th>
                      <th>{copy.orders.guest}</th>
                      <th>{copy.orders.total}</th>
                      <th>{copy.orders.status}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredOrders.map((o) => (
                      <tr key={o.id}>
                        <td>
                          <button type="button" className="ad-link ad-person-open" title={copy.orders.open} onClick={() => void openOrderCard(o.id)}>
                            <strong title={o.id}>{formatOrderId(o.id)}</strong>
                          </button>
                          <div className="ad-muted">{formatWhen(o.created_at)}</div>
                        </td>
                        <td>{nameOf(o)}</td>
                        <td className="ad-muted">
                          {o.guest_name}
                          <br />
                          {o.guest_email}
                        </td>
                        <td>
                          <strong>{formatMoney(o.total, intl)}</strong>
                          {o.paid && <div className="ad-good">{copy.orders.paid}</div>}
                        </td>
                        <td>
                          <StatusBadge status={o.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {filteredOrders.length === 0 && (
                  <div className="ad-empty">
                    <strong>{copy.orders.emptyTitle}</strong>
                    {copy.orders.emptyHint}
                  </div>
                )}
              </div>
              </>
            )}

            {section === "changes" && (
              <>
                <div className="ad-toolbar ad-toolbar--filters">
                  <label className="ad-filter-field">
                    <span className="ad-filter-label">{copy.changes.status}</span>
                    <SelectMenu
                      value={changeStatusFilter}
                      onChange={(value) => setChangeStatusFilter(value as ChangeStatusFilter)}
                      options={changeFilterOptions}
                      ariaLabel={copy.changes.status}
                      size="compact"
                    />
                  </label>
                </div>
              <div className="ad-table-wrap" style={{ padding: "8px 12px 16px" }}>
                {filteredChanges.length === 0 ? (
                  <div className="ad-empty">
                    <strong>{copy.changes.emptyTitle}</strong>
                    {copy.changes.emptyHint}
                  </div>
                ) : (
                  <div className="ad-history">
                    {filteredChanges.map((c) => {
                      const open = openChangeId === c.id;
                      const fieldCount = (c.changes ?? []).filter((row) => row.field !== "photos").length;
                      const photoCount = (c.patch?.add_photos?.length ?? 0) + (c.patch?.remove_photos?.length ?? 0);
                      const summaryCount = fieldCount + photoCount;
                      const venueLabel = c.application_name
                        ? nameOf({ name: c.application_name })
                        : c.application_id.slice(0, 8);
                      return (
                        <article key={c.id} className={`ad-history-card${open ? " is-open" : ""}`}>
                          <button
                            type="button"
                            className="ad-history-head"
                            aria-expanded={open}
                            onClick={() => setOpenChangeId(open ? null : c.id)}
                          >
                            <div className="ad-history-main">
                              <strong>{venueLabel}</strong>
                              <div className="ad-history-meta">
                                <span>{copy.changes.kindProfile}</span>
                                <span>{formatWhen(c.created_at)}</span>
                                {summaryCount > 0 && (
                                  <span>{fill(copy.changes.fieldsCount, { count: summaryCount })}</span>
                                )}
                                {c.status === "PENDING" && (
                                  <SlaBadge iso={c.created_at} now={now} copy={copy.changes} />
                                )}
                              </div>
                            </div>
                            <div className="ad-history-side">
                              <StatusBadge status={c.status} />
                              <span className="ad-history-toggle">{open ? copy.changes.close : copy.changes.open}</span>
                            </div>
                          </button>
                          {open && (
                            <div className="ad-history-detail">
                              <dl className="ad-history-kv">
                                <div>
                                  <dt>{copy.changes.kind}</dt>
                                  <dd>{copy.changes.kindProfile}</dd>
                                </div>
                                <div>
                                  <dt>{copy.changes.venue}</dt>
                                  <dd>
                                    <button
                                      type="button"
                                      className="ad-link"
                                      onClick={() => go("companies", venueLabel)}
                                    >
                                      {venueLabel} · {copy.changes.linkVenue}
                                    </button>
                                  </dd>
                                </div>
                                <div>
                                  <dt>{copy.changes.submittedBy}</dt>
                                  <dd>{c.owner_name?.trim() || c.owner_user_id.slice(0, 8)}</dd>
                                </div>
                                {(c.reviewed_by_name || c.reviewed_by) && (
                                  <div>
                                    <dt>{copy.changes.moderatedBy}</dt>
                                    <dd>{c.reviewed_by_name?.trim() || c.reviewed_by}</dd>
                                  </div>
                                )}
                                <div>
                                  <dt>{copy.changes.decision}</dt>
                                  <dd>
                                    <StatusBadge status={c.status} />
                                    {c.reviewed_at && (
                                      <span className="ad-muted"> · {fill(copy.changes.reviewed, { time: formatWhen(c.reviewed_at) })}</span>
                                    )}
                                  </dd>
                                </div>
                                {c.note && (
                                  <div>
                                    <dt>{copy.changes.reason}</dt>
                                    <dd>{c.note}</dd>
                                  </div>
                                )}
                              </dl>
                              <div className="ad-history-diff">
                                <h4>{copy.changes.fieldsTitle}</h4>
                                {(c.changes?.length || c.patch?.add_photos?.length || c.patch?.remove_photos?.length) ? (
                                  <ChangeDiff
                                    changes={c.changes}
                                    patch={c.patch}
                                    copy={copy.changes}
                                    onPhoto={(urls, index) => setLightbox({ urls, index })}
                                  />
                                ) : (
                                  <span className="ad-muted">{copy.changes.noDiff}</span>
                                )}
                              </div>
                              {c.status === "PENDING" && (
                                <div className="ad-history-actions">
                                  <div className="ad-row-actions">
                                    <button
                                      type="button"
                                      className="btn btn--primary btn--sm"
                                      disabled={busy}
                                      onClick={() => requestApproveChange(c)}
                                    >
                                      {copy.changes.approve}
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn--danger-outline btn--sm"
                                      disabled={busy}
                                      onClick={() => {
                                        setRejectChangeFor(rejectChangeFor === c.id ? null : c.id);
                                        setChangeNote("");
                                      }}
                                    >
                                      {copy.changes.reject}
                                    </button>
                                  </div>
                                  {rejectChangeFor === c.id && (
                                    <div className="ad-reject">
                                      <RejectPresets
                                        presets={copy.changes.rejectPresets}
                                        onPick={(value) => setChangeNote(value)}
                                      />
                                      <textarea
                                        value={changeNote}
                                        onChange={(e) => setChangeNote(e.target.value)}
                                        placeholder={copy.changes.rejectReason}
                                      />
                                      <button
                                        type="button"
                                        className="btn btn--danger btn--sm"
                                        disabled={busy || changeNote.trim().length < 3}
                                        onClick={() =>
                                          void run(async () => {
                                            await adminReviewChangeRequest(c.id, "REJECTED", changeNote.trim());
                                            setRejectChangeFor(null);
                                            setChangeNote("");
                                          }, copy.changes.rejected)
                                        }
                                      >
                                        {copy.changes.confirmReject}
                                      </button>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
              </>
            )}

            {section === "activity" && (
              <>
                <div className="ad-toolbar ad-toolbar--filters">
                  <label className="ad-filter-field">
                    <span className="ad-filter-label">{copy.activity.feedLabel}</span>
                    <SelectMenu
                      value={activityFeed}
                      onChange={(value) => {
                        setActivityFeed(value as ActivityFeed);
                        setActivityType("");
                        setActivityVenue("");
                        setOpenActivityId(null);
                        setOpenAuditId(null);
                      }}
                      options={feedOptions}
                      ariaLabel={copy.activity.feedLabel}
                      size="compact"
                    />
                  </label>
                  <AdminDateMenu
                    label={copy.filters.from}
                    value={activityFrom}
                    onChange={setActivityFrom}
                    locale={locale}
                    placeholder={copy.filters.pickDate}
                    clearLabel={copy.filters.clearDate}
                  />
                  <AdminDateMenu
                    label={copy.filters.to}
                    value={activityTo}
                    onChange={setActivityTo}
                    locale={locale}
                    placeholder={copy.filters.pickDate}
                    clearLabel={copy.filters.clearDate}
                  />
                  <label className="ad-filter-field">
                    <span className="ad-filter-label">{copy.activity.filterActor}</span>
                    <SelectMenu
                      value={activityActor}
                      onChange={setActivityActor}
                      options={activityActorOptions}
                      ariaLabel={copy.activity.filterActor}
                      size="compact"
                    />
                  </label>
                  {activityFeed === "venues" && (
                    <label className="ad-filter-field">
                      <span className="ad-filter-label">{copy.activity.filterVenue}</span>
                      <SelectMenu
                        value={activityVenue}
                        onChange={setActivityVenue}
                        options={activityVenueOptions}
                        ariaLabel={copy.activity.filterVenue}
                        size="compact"
                      />
                    </label>
                  )}
                  <label className="ad-filter-field">
                    <span className="ad-filter-label">{copy.activity.filterType}</span>
                    <SelectMenu
                      value={activityType}
                      onChange={setActivityType}
                      options={activityTypeOptions}
                      ariaLabel={copy.activity.filterType}
                      size="compact"
                    />
                  </label>
                </div>
              <div className="ad-table-wrap" style={{ padding: "8px 16px 16px" }}>
                {activityFeed === "platform" ? (
                  audit.length === 0 ? (
                    <div className="ad-empty">
                      <strong>
                        {activityQ ? copy.activity.emptySearchTitle : copy.activity.emptyPlatformTitle}
                      </strong>
                      {activityQ ? copy.activity.emptySearchHint : copy.activity.emptyPlatformHint}
                    </div>
                  ) : (
                    <div className="ad-activity">
                      {audit.map((entry) => {
                        const open = openAuditId === entry.id;
                        const actorRole =
                          copy.activity.actor[entry.actor_role as keyof typeof copy.activity.actor] ??
                          copy.activity.actor.unknown;
                        const actorLabel = entry.actor_name || entry.actor_email || "—";
                        const canOpen =
                          Boolean(entry.before && Object.keys(entry.before).length) ||
                          Boolean(entry.after && Object.keys(entry.after).length) ||
                          Boolean(entry.note);
                        return (
                          <div key={entry.id} className={`ad-activity-row${open ? " is-open" : ""}`}>
                            <div className="ad-activity-when">{formatWhen(entry.created_at)}</div>
                            <div className="ad-activity-body">
                              <div className="ad-activity-title">
                                <strong>{platformActions[entry.action] ?? entry.action}</strong>
                                {canOpen && (
                                  <button
                                    type="button"
                                    className="ad-history-toggle"
                                    aria-expanded={open}
                                    onClick={() => setOpenAuditId(open ? null : entry.id)}
                                  >
                                    {open ? copy.activity.close : copy.activity.open}
                                  </button>
                                )}
                              </div>
                              <div className="ad-activity-meta">
                                <span>
                                  {entry.actor_user_id ? (
                                    <button
                                      type="button"
                                      className="ad-link"
                                      onClick={() => go("people", actorLabel)}
                                      title={copy.activity.openUser}
                                    >
                                      {fill(copy.activity.by, { name: actorLabel, role: actorRole })}
                                    </button>
                                  ) : (
                                    fill(copy.activity.by, { name: actorLabel, role: actorRole })
                                  )}
                                </span>
                                {(entry.target_type || entry.target_id) && (
                                  <span>
                                    {copy.activity.target}: {entry.target_type}
                                    {entry.target_id ? ` · ${entry.target_id.slice(0, 8)}` : ""}
                                  </span>
                                )}
                                {entry.note && !open && <span>{entry.note}</span>}
                              </div>
                              {open && (
                                <div className="ad-history-detail ad-history-detail--nested">
                                  {entry.note && (
                                    <p className="ad-activity-note">
                                      <b>{copy.changes.reason}:</b> {entry.note}
                                    </p>
                                  )}
                                  <div className="ad-history-diff">
                                    <h4>{copy.activity.beforeAfter}</h4>
                                    <AuditDiff entry={entry} fieldLabels={copy.activity.fields} />
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )
                ) : activity.length === 0 ? (
                  <div className="ad-empty">
                    <strong>{activityQ ? copy.activity.emptySearchTitle : copy.activity.emptyTitle}</strong>
                    {activityQ ? copy.activity.emptySearchHint : copy.activity.emptyHint}
                  </div>
                ) : (
                  <div className="ad-activity">
                    {activity.map((entry) => {
                      const actorKey = entry.actor.role === "admin" ? "admin" : entry.actor.role;
                      const actorRole =
                        copy.activity.actor[actorKey as keyof typeof copy.activity.actor] ?? entry.actor.role;
                      const open = openActivityId === entry.id;
                      const isVenueModeration = VENUE_MODERATION_ACTIONS.has(entry.action);
                      const linked = entry.change_request_id
                        ? changes.find((c) => c.id === entry.change_request_id)
                        : undefined;
                      const app =
                        appsById.get(entry.target_id ?? "") ||
                        [...appsById.values()].find((a) => a.id === entry.venue_id || a.venue_id === entry.venue_id);
                      const related = activity.filter(
                        (row) =>
                          row.venue_id === entry.venue_id ||
                          (entry.target_id && (row.target_id === entry.target_id || row.venue_id === entry.target_id)),
                      );
                      const submittedEntry = related.find((row) => row.action === "APPLICATION_SUBMITTED");
                      const decidedEntry = related.find(
                        (row) => row.action === "APPLICATION_APPROVED" || row.action === "APPLICATION_REJECTED",
                      );
                      const profileSnapshot = related.find(
                        (row) => row.action === "PROFILE_UPDATED" && (row.changes?.length ?? 0) > 0,
                      );
                      const moderationChanges =
                        (entry.changes?.length ? entry.changes : undefined) ||
                        (isVenueModeration ? profileSnapshot?.changes : undefined) ||
                        linked?.changes;
                      const canOpen =
                        (entry.changes?.length ?? 0) > 0 ||
                        Boolean(entry.note) ||
                        Boolean(entry.change_request_id) ||
                        isVenueModeration;
                      const submitterName =
                        linked?.owner_name?.trim() ||
                        submittedEntry?.actor.name ||
                        (app ? ownerNameOf(app) : "") ||
                        (entry.actor.role !== "admin" ? entry.actor.name : "");
                      const moderatorName =
                        linked?.reviewed_by_name?.trim() ||
                        decidedEntry?.actor.name ||
                        (entry.actor.role === "admin" ? entry.actor.name : "");
                      const decisionStatus =
                        linked?.status ||
                        (entry.action === "APPLICATION_APPROVED" || entry.action === "APPLICATION_PUBLISHED"
                          ? "APPROVED"
                          : entry.action === "APPLICATION_REJECTED"
                            ? "REJECTED"
                            : entry.action === "REVIEW_STARTED"
                              ? "UNDER_REVIEW"
                              : entry.action === "APPLICATION_SUBMITTED"
                                ? "SUBMITTED"
                                : app?.status);
                      const reasonText = linked?.note || entry.note || app?.reject_reason || "";
                      const actorLabel = entry.actor.name || "—";
                      const venueLabel = entry.target_label || (app ? nameOf(app) : "");
                      return (
                        <div key={entry.id} className={`ad-activity-row${open ? " is-open" : ""}`}>
                          <div className="ad-activity-when">{formatWhen(entry.created_at)}</div>
                          <div className="ad-activity-body">
                            <div className="ad-activity-title">
                              <strong>{historyActions[entry.action] ?? entry.action}</strong>
                              {canOpen && (
                                <button
                                  type="button"
                                  className="ad-history-toggle"
                                  aria-expanded={open}
                                  onClick={() => setOpenActivityId(open ? null : entry.id)}
                                >
                                  {open ? copy.activity.close : copy.activity.open}
                                </button>
                              )}
                            </div>
                            <div className="ad-activity-meta">
                              <span>
                                {entry.actor.user_id ? (
                                  <button
                                    type="button"
                                    className="ad-link"
                                    onClick={() => go("people", actorLabel)}
                                    title={copy.activity.openUser}
                                  >
                                    {fill(copy.activity.by, { name: actorLabel, role: actorRole })}
                                  </button>
                                ) : (
                                  fill(copy.activity.by, { name: actorLabel, role: actorRole })
                                )}
                              </span>
                              {venueLabel && (
                                <span>
                                  {copy.activity.venue}:{" "}
                                  <button
                                    type="button"
                                    className="ad-link"
                                    onClick={() => go("companies", venueLabel)}
                                    title={copy.activity.openVenue}
                                  >
                                    {venueLabel}
                                  </button>
                                </span>
                              )}
                              {entry.note && !open && <span>{entry.note}</span>}
                            </div>
                            {open && (
                              <div className="ad-history-detail ad-history-detail--nested">
                                {(linked || isVenueModeration) && (
                                  <dl className="ad-history-kv">
                                    <div>
                                      <dt>{copy.changes.kind}</dt>
                                      <dd>{linked ? copy.changes.kindProfile : copy.activity.kindVenue}</dd>
                                    </div>
                                    {submitterName && (
                                      <div>
                                        <dt>{copy.changes.submittedBy}</dt>
                                        <dd>{submitterName}</dd>
                                      </div>
                                    )}
                                    {moderatorName && (
                                      <div>
                                        <dt>{copy.changes.moderatedBy}</dt>
                                        <dd>{moderatorName}</dd>
                                      </div>
                                    )}
                                    {decisionStatus && (
                                      <div>
                                        <dt>{copy.changes.decision}</dt>
                                        <dd>
                                          <StatusBadge status={decisionStatus} />
                                        </dd>
                                      </div>
                                    )}
                                    {reasonText && (
                                      <div>
                                        <dt>{copy.changes.reason}</dt>
                                        <dd>{reasonText}</dd>
                                      </div>
                                    )}
                                  </dl>
                                )}
                                {!linked && !isVenueModeration && entry.note && (
                                  <p className="ad-activity-note">
                                    <b>{copy.changes.reason}:</b> {entry.note}
                                  </p>
                                )}
                                <div className="ad-history-diff">
                                  <h4>{copy.activity.fieldsTitle}</h4>
                                  {moderationChanges?.length || linked?.patch?.add_photos?.length || linked?.patch?.remove_photos?.length ? (
                                    <ChangeDiff
                                      changes={moderationChanges}
                                      patch={linked?.patch}
                                      copy={copy.changes}
                                    />
                                  ) : app && isVenueModeration ? (
                                    <div className="ad-diff">
                                      <div>
                                        <b>{copy.changes.fields.name}:</b> {nameOf(app) || "—"}
                                      </div>
                                      {app.phone && (
                                        <div>
                                          <b>{copy.changes.fields.phone}:</b> {app.phone}
                                        </div>
                                      )}
                                      {app.email && (
                                        <div>
                                          <b>{copy.changes.fields.email}:</b> {app.email}
                                        </div>
                                      )}
                                      {(pickLocale(app.address, locale) || pickLocale(app.address, "ru")) && (
                                        <div>
                                          <b>{copy.changes.fields.address}:</b>{" "}
                                          {pickLocale(app.address, locale) || pickLocale(app.address, "ru")}
                                        </div>
                                      )}
                                      {app.hours_text && (
                                        <div>
                                          <b>{copy.changes.fields.hours}:</b> {app.hours_text}
                                        </div>
                                      )}
                                    </div>
                                  ) : (
                                    <span className="ad-muted">{copy.changes.noDiff}</span>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                {activityCursor && (
                  <div style={{ marginTop: 12 }}>
                    <button type="button" className="btn btn--secondary btn--md" disabled={busy} onClick={() => void loadMoreActivity()}>
                      {copy.activity.loadMore}
                    </button>
                  </div>
                )}
              </div>
              </>
            )}

            {section === "crm" && (
              <div className="ad-crm-grid">
                <article>
                  <h3>{copy.crm.mapTitle}</h3>
                  <ul>
                    <li>{copy.crm.people}</li>
                    <li>{copy.crm.companies}</li>
                    <li>{copy.crm.reservations}</li>
                  </ul>
                  <p className="ad-muted">{copy.crm.mapHint}</p>
                </article>
                <article>
                  <h3>{copy.crm.connection}</h3>
                  <dl className="ad-kv">
                    <div>
                      <dt>{copy.crm.syncLabel}</dt>
                      <dd className={crm?.healthy ? "ad-good" : undefined}>{copy.crmStatus[health]}</dd>
                    </div>
                    <div>
                      <dt>{copy.crm.webhookLabel}</dt>
                      <dd>
                        {crm?.last_webhook_at
                          ? formatWhen(crm.last_webhook_at)
                          : crm?.webhook_configured
                            ? copy.crm.webhookWaiting
                            : copy.crm.webhookOff}
                      </dd>
                    </div>
                    {crm?.last_success_at && (
                      <div>
                        <dt>{copy.crm.lastSuccess}</dt>
                        <dd>{formatWhen(crm.last_success_at)}</dd>
                      </div>
                    )}
                  </dl>
                  {crm?.last_error && <p className="ad-bad">{crm.last_error}</p>}
                  <div className="ad-card-actions">
                    <a className="btn btn--primary btn--md" href={crm?.crm_url || "/crm"} target="_blank" rel="noreferrer">
                      {copy.crm.open}
                    </a>
                    <button
                      type="button"
                      className="btn btn--secondary btn--md"
                      disabled={busy || !crm?.enabled || crm.running}
                      onClick={() => void reconcile()}
                    >
                      {copy.crm.sync}
                    </button>
                  </div>
                </article>
              </div>
            )}
          </div>
        </main>
      </div>

      <ApplicationDetailModal
        app={detailApp}
        locale={locale}
        intl={intl}
        copy={copy}
        cuisineLabels={cuisineLabels}
        ownerName={detailApp ? ownerNameOf(detailApp) : ""}
        busy={busy}
        onClose={() => setDetailAppId(null)}
        onLightbox={(index) =>
          setLightbox({ urls: detailApp?.photo_urls ?? [], index })
        }
        onTake={(id) =>
          void run(
            () => adminReviewApplication(id, { status: "UNDER_REVIEW" }).then(() => undefined),
            copy.moderation.taken,
          )
        }
        onApprove={(id) =>
          void run(
            () => adminReviewApplication(id, { status: "APPROVED" }).then(() => undefined),
            copy.moderation.approved,
          )
        }
        onReject={(id, reason) =>
          void run(async () => {
            await adminReviewApplication(id, { status: "REJECTED", reject_reason: reason });
            setDetailAppId(null);
          }, copy.moderation.rejected)
        }
        onPublish={(id) =>
          void run(() => adminPublishApplication(id).then(() => undefined), copy.moderation.published)
        }
      />
      <PhotoLightbox
        urls={lightbox?.urls ?? []}
        index={lightbox?.index ?? -1}
        title={copy.moderation.lightbox}
        closeLabel={copy.moderation.closeLightbox}
        onClose={() => setLightbox(null)}
        onIndex={(next) => setLightbox((prev) => (prev ? { ...prev, index: next } : prev))}
      />
      <ConfirmDialog
        open={Boolean(confirmChangeId)}
        title={copy.changes.confirmCriticalTitle}
        body={copy.changes.confirmCriticalBody}
        confirmLabel={copy.changes.confirmCriticalConfirm}
        cancelLabel={copy.changes.confirmCancel}
        tone="primary"
        busy={busy}
        onConfirm={() => {
          if (confirmChangeId) void approveChange(confirmChangeId);
        }}
        onCancel={() => setConfirmChangeId(null)}
      />
      {orderCard ? (
        <OrderCardModal
          key={orderCard.id}
          order={orderCard.order}
          loading={!orderCard.order && !orderCard.failed}
          failed={orderCard.failed}
          locale={locale}
          intl={intl}
          copy={copy}
          formatWhen={formatWhen}
          busy={orderBusy}
          onRefund={(input) => void refundOrder(input)}
          onClose={() => setOrderCard(null)}
        />
      ) : null}
      <PersonCardModal
        card={personCard}
        locale={locale}
        intl={intl}
        copy={copy}
        roleLabel={roleLabel}
        formatWhen={formatWhen}
        busy={busy || personCardLoading}
        onClose={() => setPersonCard(null)}
      />
      <ConfirmDialog
        open={Boolean(personConfirm)}
        title={
          personConfirm?.kind === "role"
            ? tr("admin.people.confirm_role_title")
            : personConfirm?.blocked
              ? tr("admin.people.confirm_block_title")
              : tr("admin.people.confirm_unblock_title")
        }
        body={
          personConfirm?.kind === "role"
            ? tr("admin.people.confirm_role_body", {
                name: personName(personConfirm.person),
                from: roleLabel(personConfirm.person.role),
                to: roleLabel(personConfirm.role),
              })
            : personConfirm
              ? tr(personConfirm.blocked ? "admin.people.confirm_block_body" : "admin.people.confirm_unblock_body", {
                  name: personName(personConfirm.person),
                })
              : undefined
        }
        confirmLabel={tr("admin.people.confirm")}
        cancelLabel={tr("admin.people.cancel")}
        tone={personConfirm?.kind === "block" && personConfirm.blocked ? "danger" : "primary"}
        busy={busy}
        onConfirm={() => {
          if (!personConfirm) return;
          if (personConfirm.kind === "role") void updatePerson(personConfirm.person, { role: personConfirm.role });
          else void updatePerson(personConfirm.person, { blocked: personConfirm.blocked });
        }}
        onCancel={() => setPersonConfirm(null)}
      />
    </PanelShell>
  );
}
