"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocale } from "@/components/locale-provider";
import { SelectMenu, type SelectMenuOption } from "@/components/ui/select-menu";
import {
  listMyChangeRequests,
  listVenueActivity,
  pickLocale,
  type LocalizedString,
  type ProfileChangeRequest,
  type VenueApplication,
} from "@/lib/api";
import { formatClock, formatDay, dayKey, addDays, VENUE_TIME_ZONE } from "@/lib/cabinet-bookings";
import { pluralize } from "@/lib/cabinet-helpers";
import {
  clip,
  countBy,
  DEFAULT_HISTORY_FILTERS,
  filterEntries,
  filtersActive,
  formatChangeValue,
  groupEntriesByDay,
  isRuleField,
  normalizeField,
  OPAQUE_FIELDS,
  linkChangeRequests,
  patchRows,
  sortEntries,
  toCsv,
  toHistoryEntry,
  type ChangeValueCopy,
  type HistoryActor,
  type HistoryCategory,
  type HistoryCategoryFilter,
  type HistoryEntry,
  type HistoryFilters,
  type HistoryPeriod,
  type HistoryTarget,
  type HistoryWho,
  type PatchRow,
} from "@/lib/cabinet-history";
import { getSiteCopy } from "@/lib/site-copy";

const PAGE_SIZE = 30;
/** Entries asked of the API at once (its maximum is 200). */
const FEED_PAGE = 200;
const ALL = "all";

/** Cabinet sections an entry can open. */
export type HistoryOpenTarget = Exclude<HistoryTarget, "venue" | null>;

/** One venue's journal; `loadedAt` is the last successful load, `cursor` continues to older entries. */
type VenueLog = { entries: HistoryEntry[]; failed: boolean; loadedAt: number | null; cursor?: string };

type Props = {
  apps: VenueApplication[];
  selectedId: string;
  ownerId: string;
  ownerName: string;
  /** City id → name in the current language, for requested city changes. */
  cityNames: Record<string, string>;
  /** Bumped by the cabinet after it changes the venue, so the log reloads. */
  refreshKey: number;
  onOpen: (applicationId: string, target: HistoryOpenTarget) => void;
  onSelectVenue: (applicationId: string) => void;
};

const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));

const capitalize = (value: string) => (value ? value[0].toLocaleUpperCase() + value.slice(1) : value);

/* ---------- Icons ---------- */

function Svg({ children, size = 16 }: { children: ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

const CATEGORY_ICONS: Record<HistoryCategory, ReactNode> = {
  bookings: (
    <Svg>
      <rect x="3.5" y="5" width="17" height="15" rx="2.5" />
      <path d="M8 3v4M16 3v4M3.5 10h17" />
      <path d="m9 15 2 2 4-4" />
    </Svg>
  ),
  floor: (
    <Svg>
      <rect x="3.5" y="3.5" width="17" height="17" rx="2.5" />
      <circle cx="9" cy="9" r="2" />
      <rect x="13" y="13" width="4.5" height="4.5" rx="1" />
    </Svg>
  ),
  menu: (
    <Svg>
      <path d="M7 3v8a2 2 0 0 0 2 2v8" />
      <path d="M5 3v5M9 3v5" />
      <path d="M17 21V3c-2 1.5-3 4-3 7v4h3" />
    </Svg>
  ),
  team: (
    <Svg>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" />
      <path d="M16 4.5a3.2 3.2 0 0 1 0 6.4M18 14c1.9.8 3 2.9 3 6" />
    </Svg>
  ),
  rules: (
    <Svg>
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </Svg>
  ),
  profile: (
    <Svg>
      <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z" />
      <path d="m13.5 6.5 4 4" />
    </Svg>
  ),
  photos: (
    <Svg>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <circle cx="9" cy="10" r="1.8" />
      <path d="m21 16-5-5-9 8" />
    </Svg>
  ),
  moderation: (
    <Svg>
      <path d="M12 3 5 6v5c0 4.4 3 8.3 7 10 4-1.7 7-5.6 7-10V6l-7-3Z" />
      <path d="m9 12 2 2 4-4" />
    </Svg>
  ),
  changes: (
    <Svg>
      <path d="M4 8h13l-3-3" />
      <path d="M20 16H7l3 3" />
    </Svg>
  ),
  other: (
    <Svg>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" />
    </Svg>
  ),
};

function SearchIcon() {
  return (
    <Svg>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.2-4.2" />
    </Svg>
  );
}

function CloseIcon() {
  return (
    <Svg size={14}>
      <path d="M6 6l12 12M18 6 6 18" />
    </Svg>
  );
}

function RefreshIcon() {
  return (
    <Svg>
      <path d="M20 11a8 8 0 0 0-14.6-4.5L4 8" />
      <path d="M4 3v5h5" />
      <path d="M4 13a8 8 0 0 0 14.6 4.5L20 16" />
      <path d="M20 21v-5h-5" />
    </Svg>
  );
}

function DownloadIcon() {
  return (
    <Svg>
      <path d="M12 4v11" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 20h14" />
    </Svg>
  );
}

function ArrowIcon() {
  return (
    <Svg size={14}>
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </Svg>
  );
}

function ExternalIcon() {
  return (
    <Svg size={14}>
      <path d="M14 4h6v6" />
      <path d="M20 4 10 14" />
      <path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" />
    </Svg>
  );
}

function HistoryIcon() {
  return (
    <Svg size={22}>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l3 2" />
    </Svg>
  );
}

function InfoIcon() {
  return (
    <Svg>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </Svg>
  );
}

/* ---------- Panel ---------- */

type ChangeRow = { label: string; before: string; after: string; opaque: boolean };

type Described = HistoryEntry & {
  title: string;
  /** The author as shown: «Вы», a moderator, the system, or the name the journal stored. */
  actorLabel: string;
  venueName: string;
  fieldLabels: string[];
  changeRows: ChangeRow[];
  request?: ProfileChangeRequest;
  requestRows: { label: string; value: string; empty: boolean }[];
  noteLabel: string;
  search: string;
};

export function CabinetHistoryPanel({
  apps,
  selectedId,
  ownerId,
  ownerName,
  cityNames,
  refreshKey,
  onOpen,
  onSelectVenue,
}: Props) {
  const { locale } = useLocale();
  const siteCopy = useMemo(() => getSiteCopy(locale), [locale]);
  const copy = siteCopy.cabinet.history;
  const entriesForms = copy.entriesForms;

  // The venue picked in the sidebar is the default; switching it there follows here.
  const [scope, setScope] = useState<string>(selectedId);
  const [followed, setFollowed] = useState(selectedId);
  if (followed !== selectedId) {
    setFollowed(selectedId);
    setScope(selectedId);
  }
  const multiVenue = apps.length > 1;
  const effectiveScope = scope === ALL && multiVenue ? ALL : apps.some((app) => app.id === scope) ? scope : selectedId;
  const scopeIds = useMemo(
    () => (effectiveScope === ALL ? apps.map((app) => app.id) : [effectiveScope]),
    [apps, effectiveScope],
  );
  const scopeKey = scopeIds.join("|");

  const [logs, setLogs] = useState<Record<string, VenueLog>>({});
  const [requests, setRequests] = useState<ProfileChangeRequest[]>([]);
  const [requestsFailed, setRequestsFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [filters, setFilters] = useState<HistoryFilters>(DEFAULT_HISTORY_FILTERS);
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [now, setNow] = useState(() => Date.now());
  const loadSeq = useRef(0);

  const [loadingOlder, setLoadingOlder] = useState(false);

  const load = useCallback(
    async (ids: string[]) => {
      const seq = ++loadSeq.current;
      setRefreshing(true);
      const [activity, changeRequests] = await Promise.all([
        Promise.allSettled(ids.map((id) => listVenueActivity({ venue_id: id, limit: FEED_PAGE }))),
        listMyChangeRequests().then(
          (list) => ({ ok: true as const, list }),
          () => ({ ok: false as const, list: [] as ProfileChangeRequest[] }),
        ),
      ]);
      // A later load (another venue, a refresh) wins; this one is stale.
      if (seq !== loadSeq.current) return;
      setLogs((current) => {
        const next = { ...current };
        ids.forEach((id, index) => {
          const result = activity[index];
          if (result.status === "fulfilled") {
            next[id] = {
              entries: result.value.activity
                .map((row) => toHistoryEntry(row, ownerId, id))
                .filter((row): row is HistoryEntry => row !== null),
              failed: false,
              loadedAt: Date.now(),
              cursor: result.value.next_cursor,
            };
          } else {
            // Keep what was shown before; only mark the venue as failed.
            next[id] = { ...current[id], entries: current[id]?.entries ?? [], failed: true, loadedAt: current[id]?.loadedAt ?? null };
          }
        });
        return next;
      });
      if (changeRequests.ok) setRequests(changeRequests.list);
      setRequestsFailed(!changeRequests.ok);
      setNow(Date.now());
      setRefreshing(false);
    },
    [ownerId],
  );

  /** The next, older page of every venue in view that has one; a failed page keeps its cursor for a retry. */
  const loadOlder = useCallback(
    async (ids: string[]) => {
      const pending = ids.filter((id) => logs[id]?.cursor);
      if (!pending.length) return;
      const seq = loadSeq.current;
      setLoadingOlder(true);
      const pages = await Promise.allSettled(pending.map((id) => listVenueActivity({ venue_id: id, cursor: logs[id]?.cursor, limit: FEED_PAGE })));
      setLoadingOlder(false);
      // A reload since then replaced the lists; these pages would not fit them.
      if (seq !== loadSeq.current) return;
      setLogs((current) => {
        const next = { ...current };
        pending.forEach((id, index) => {
          const page = pages[index];
          const log = current[id];
          if (!log || page.status !== "fulfilled") return;
          const seen = new Set(log.entries.map((entry) => entry.id));
          const older = page.value.activity
            .map((row) => toHistoryEntry(row, ownerId, id))
            .filter((row): row is HistoryEntry => row !== null && !seen.has(row.id));
          next[id] = { ...log, entries: [...log.entries, ...older], cursor: page.value.next_cursor };
        });
        return next;
      });
    },
    [logs, ownerId],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void load(scopeKey.split("|").filter(Boolean)), 0);
    return () => window.clearTimeout(timer);
  }, [load, scopeKey, refreshKey]);

  // Keeps «today» / «yesterday» right when the cabinet stays open past midnight.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const appById = useMemo(() => new Map(apps.map((app) => [app.id, app])), [apps]);
  const venueTitle = useCallback(
    (app: VenueApplication | undefined) =>
      app ? pickLocale(app.name, locale) || pickLocale(app.name, "ru") || siteCopy.cabinet.ui.newVenue : "",
    [locale, siteCopy],
  );

  const scopeLogs = scopeIds.map((id) => logs[id]);
  const firstLoad = scopeLogs.some((log) => !log);
  const failedIds = scopeIds.filter((id) => logs[id]?.failed);
  const allFailed = !firstLoad && failedIds.length === scopeIds.length && scopeLogs.every((log) => !log?.entries.length);
  // The oldest successful load of the venues in view: «updated at» never claims more than is true.
  const loadedTimes = scopeLogs.map((log) => log?.loadedAt ?? null);
  const updatedAt = loadedTimes.some((time) => time === null) ? null : Math.min(...(loadedTimes as number[]));
  const hasOlder = scopeLogs.some((log) => Boolean(log?.cursor));

  const entries = useMemo(
    () => sortEntries(scopeIds.flatMap((id) => logs[id]?.entries ?? [])),
    [logs, scopeIds],
  );
  const links = useMemo(() => linkChangeRequests(entries, requests), [entries, requests]);

  const formatValue = useCallback(
    (row: PatchRow): { value: string; empty: boolean } => {
      const value = row.value;
      const text = (() => {
        switch (row.field) {
          case "name":
          case "address":
          case "description": {
            const picked =
              typeof value === "string"
                ? value
                : pickLocale(value as LocalizedString, locale) || pickLocale(value as LocalizedString, "ru");
            return row.field === "description" ? clip(picked) : picked.trim();
          }
          case "cuisine":
            return Array.isArray(value) ? value.filter(Boolean).join(", ") : String(value ?? "");
          case "venue_type": {
            const chips = siteCopy.discover.chips as Record<string, string>;
            return value ? chips[String(value)] ?? String(value) : "";
          }
          case "city":
            return value ? cityNames[String(value)] ?? String(value) : "";
          case "location": {
            const point = value as { lat?: number; lng?: number };
            const fmt = (n?: number) => (Number.isFinite(n) ? (n as number).toFixed(5) : "—");
            return `${fmt(point.lat)}, ${fmt(point.lng)}`;
          }
          case "price_level": {
            const level = Number(value);
            return copy.priceLevels[level - 1] ?? String(value ?? "");
          }
          case "average_check":
            return value === null || value === undefined || value === "" ? "" : fill(copy.averageValue, { n: Number(value) });
          default:
            return String(value ?? "").trim();
        }
      })();
      return text ? { value: text, empty: false } : { value: copy.emptyValue, empty: true };
    },
    [cityNames, copy, locale, siteCopy],
  );

  const valueCopy: ChangeValueCopy = useMemo(
    () => ({ ...copy.values, roles: siteCopy.cabinet.roles.presets as Record<string, string> }),
    [copy, siteCopy],
  );

  const described: Described[] = useMemo(() => {
    const actorLabel = (entry: HistoryEntry) =>
      entry.actor === "owner"
        ? ownerName || copy.actorOwnerFallback
        : entry.actor === "seatiko"
          ? copy.actorSeatiko
          : entry.actor === "system"
            ? copy.actorSystem
            : entry.actorName || (entry.actor === "guest" ? copy.actorGuest : copy.actorStaff);
    const fieldLabel = (key: string) => (copy.fields as Record<string, string>)[key] ?? key;
    const changeLabel = (key: string) => (copy.changeFields as Record<string, string>)[key] ?? fieldLabel(key);
    return entries.map((entry) => {
      const title = entry.known ? (copy.actions as Record<string, string>)[entry.action] : copy.otherAction;
      const request = links.get(entry.id);
      // Entries since №34 carry "was → asked" themselves; older ones show the request's values.
      const requestRows =
        request && entry.action === "PROFILE_CHANGE_REQUESTED" && !entry.changes.length
          ? patchRows(request.patch).map((row) => ({ label: fieldLabel(row.field), ...formatValue(row) }))
          : [];
      // A review lists which fields its request touched; the values sit on the request itself.
      const fieldKeys =
        request && entry.action !== "PROFILE_CHANGE_REQUESTED" ? patchRows(request.patch).map((row) => row.field) : entry.fields;
      const fieldLabels = fieldKeys.map(fieldLabel);
      const noteLabel =
        entry.action === "APPLICATION_REJECTED" || entry.action === "PROFILE_CHANGE_REJECTED"
          ? copy.rejectReason
          : entry.actor === "seatiko"
            ? copy.moderatorComment
            : copy.note;
      const venueName = venueTitle(appById.get(entry.appId));
      const changeRows: ChangeRow[] = entry.changes.map((change) => {
        if (entry.source === "profile") {
          // Profile values read like the profile form: languages, the venue format, the city, the point.
          const field = normalizeField(change.field);
          if (!field) return { label: change.field, before: String(change.before ?? ""), after: String(change.after ?? ""), opaque: false };
          return {
            label: fieldLabel(field),
            before: formatValue({ field, value: change.before }).value,
            after: formatValue({ field, value: change.after }).value,
            opaque: false,
          };
        }
        const opaque = OPAQUE_FIELDS.has(change.field);
        const created = (change.before === null || change.before === undefined) && !isRuleField(change.field);
        return {
          label: changeLabel(change.field),
          // A value set for the first time (an invite's role) reads better without «пусто →».
          before: opaque || created ? "" : formatChangeValue(change.field, change.before, valueCopy, locale),
          after: opaque ? "" : formatChangeValue(change.field, change.after, valueCopy, locale),
          opaque,
        };
      });
      const author = actorLabel(entry);
      const search = [
        title,
        author,
        venueName,
        entry.targetLabel,
        ...fieldLabels,
        ...requestRows.flatMap((row) => [row.label, row.value]),
        ...changeRows.flatMap((row) => [row.label, row.before, row.after]),
        entry.note,
        entry.known ? "" : entry.action,
      ].join(" ");
      return {
        ...entry,
        title,
        actorLabel: author,
        venueName,
        fieldLabels,
        changeRows,
        request,
        requestRows,
        noteLabel,
        search,
      };
    });
  }, [appById, copy, entries, formatValue, links, locale, ownerName, valueCopy, venueTitle]);

  const filtered = useMemo(
    () => filterEntries(described, filters, now, (entry) => entry.search),
    [described, filters, now],
  );
  const shown = filtered.slice(0, visible);
  const groups = groupEntriesByDay(shown);
  const active = filtersActive(filters);
  // Filters and counts only make sense once there is history to look through.
  const showFilters = !firstLoad && !allFailed && (described.length > 0 || active);

  // Chip counts follow the other filters, so a chip never promises entries it would not show.
  const categoryCounts = useMemo(
    () => countBy(filterEntries(described, { ...filters, category: "all" }, now, (e) => e.search), (e) => e.category),
    [described, filters, now],
  );
  const actorCounts = useMemo(() => countBy(described, (e) => e.actor), [described]);

  const update = (patch: Partial<HistoryFilters>) => {
    setFilters((current) => ({ ...current, ...patch }));
    setVisible(PAGE_SIZE);
  };

  const today = dayKey(now);
  const yesterday = addDays(today, -1);
  const dayHeading = (day: string) => {
    const relative = day === today ? copy.today : day === yesterday ? copy.yesterday : "";
    const date = capitalize(formatDay(day, locale, { weekday: true, year: day.slice(0, 4) !== today.slice(0, 4) }));
    return { relative, date };
  };

  const viewerZone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return VENUE_TIME_ZONE;
    }
  }, []);

  const categoryChips: { id: HistoryCategoryFilter; label: string }[] = [
    { id: "all", label: copy.catAll },
    { id: "bookings", label: copy.catBookings },
    { id: "floor", label: copy.catFloor },
    { id: "menu", label: copy.catMenu },
    { id: "team", label: copy.catTeam },
    { id: "rules", label: copy.catRules },
    { id: "profile", label: copy.catProfile },
    { id: "photos", label: copy.catPhotos },
    { id: "moderation", label: copy.catModeration },
    { id: "changes", label: copy.catChanges },
    { id: "other", label: copy.catOther },
  ];
  const chipCount = (id: HistoryCategoryFilter) =>
    id === "all"
      ? Object.values(categoryCounts).reduce<number>((sum, n) => sum + (n ?? 0), 0)
      : categoryCounts[id as HistoryCategory] ?? 0;
  // A chip shows when the loaded history has that kind of entry (or it is the chosen one); «other» only
  // appears when the API sends an action this screen does not know yet.
  const visibleChips = categoryChips.filter(
    (chip) => chip.id === "all" || chip.id === filters.category || described.some((e) => e.category === chip.id),
  );

  const venueOptions: SelectMenuOption[] = [
    { value: ALL, label: copy.allVenues },
    ...apps.map((app) => ({ value: app.id, label: venueTitle(app) })),
  ];
  const whoLabels: Record<HistoryActor, string> = {
    owner: copy.whoOwner,
    staff: copy.whoStaff,
    guest: copy.whoGuest,
    seatiko: copy.whoSeatiko,
    system: copy.whoSystem,
  };
  const whoOptions: SelectMenuOption[] = [
    { value: ALL, label: copy.whoAll },
    ...(Object.keys(whoLabels) as HistoryActor[])
      .filter((actor) => actorCounts[actor] || filters.who === actor || actor === "owner" || actor === "seatiko")
      .map((actor) => ({ value: actor, label: whoLabels[actor] })),
  ];
  const periodOptions: { value: HistoryPeriod; label: string }[] = [
    { value: "all", label: copy.periodAll },
    { value: "today", label: copy.periodToday },
    { value: "7d", label: copy.period7 },
    { value: "30d", label: copy.period30 },
    { value: "90d", label: copy.period90 },
  ];

  const exportCsv = () => {
    const rows = [
      [copy.csvDate, ...(multiVenue ? [copy.csvVenue] : []), copy.csvWho, copy.csvAction, copy.csvDetails, copy.csvNote],
      ...filtered.map((entry) => {
        const details = entry.requestRows.length
          ? entry.requestRows.map((row) => `${row.label}: ${row.value}`).join("; ")
          : entry.changeRows.length
            ? entry.changeRows.map((row) => (row.opaque ? row.label : `${row.label}: ${row.before ? `${row.before} → ` : ""}${row.after}`)).join("; ")
            : entry.fieldLabels.join(", ");
        return [
          `${dayKey(entry.at)} ${formatClock(entry.at)}`,
          ...(multiVenue ? [entry.venueName] : []),
          entry.actorLabel,
          entry.known ? entry.title : `${entry.title} (${entry.action})`,
          [entry.targetLabel, details].filter(Boolean).join(" — "),
          entry.note,
        ];
      }),
    ];
    const blob = new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const slug =
      effectiveScope === ALL
        ? "all"
        : venueTitle(appById.get(effectiveScope))
            .normalize("NFD")
            .replace(/[̀-ͯ]/g, "")
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-|-$/g, "") || "venue";
    link.href = url;
    link.download = `seatiko-history-${slug}-${today}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const retry = () => void load(scopeIds);

  // One venue here is the cabinet's venue too (sidebar, status); «all venues» only widens this list.
  const changeScope = (value: string) => {
    setScope(value);
    setVisible(PAGE_SIZE);
    if (value !== ALL && value !== selectedId) onSelectVenue(value);
  };

  const renderLink = (entry: Described) => {
    const app = appById.get(entry.appId);
    if (!app) return null;
    if (entry.target === "venue") {
      if (!app.venue_id) return null;
      return (
        <a className="btn btn--link ch-link" href={`/venues/${app.venue_id}`} target="_blank" rel="noopener noreferrer">
          {copy.openVenue}
          <ExternalIcon />
        </a>
      );
    }
    if (!entry.target) return null;
    const target = entry.target;
    const labels: Record<HistoryOpenTarget, string> = {
      profile: copy.openProfile,
      overview: copy.openOverview,
      reservations: copy.openReservations,
      floor: copy.openFloor,
      menu: copy.openMenu,
      staff: copy.openStaff,
      shifts: copy.openShifts,
      rules: copy.openRules,
    };
    return (
      <button type="button" className="btn btn--link ch-link" onClick={() => onOpen(entry.appId, target)}>
        {labels[target]}
        <ArrowIcon />
      </button>
    );
  };

  return (
    <section className="owner-activity ch-panel">
      <div className="owner-audit-intro ch-intro">
        <span aria-hidden="true">
          <InfoIcon />
        </span>
        <div>
          <strong>{copy.introTitle}</strong>
          <p>{copy.introText}</p>
          <p className="ch-intro-limit">{copy.notLogged}</p>
        </div>
      </div>

      {!showFilters && multiVenue && (
        <div className="ch-controls is-venue-only">
          <SelectMenu
            value={effectiveScope}
            onChange={changeScope}
            options={venueOptions}
            ariaLabel={copy.venueLabel}
            className="ch-select"
          />
        </div>
      )}

      {showFilters && (
        <div className="ch-toolbar" role="search" aria-label={copy.filtersLabel}>
          <div className="ch-chips" role="group" aria-label={copy.categoriesLabel}>
            {visibleChips.map((chip) => (
              <button
                key={chip.id}
                type="button"
                className={`chip${filters.category === chip.id ? " is-active" : ""}`}
                aria-pressed={filters.category === chip.id}
                onClick={() => update({ category: chip.id })}
              >
                {chip.label}
                <b>{chipCount(chip.id)}</b>
              </button>
            ))}
          </div>
          <div className={`ch-controls${multiVenue ? " has-venue" : ""}`}>
            <label className="ch-search">
              <SearchIcon />
              <input
                type="search"
                value={filters.query}
                onChange={(event) => update({ query: event.target.value })}
                placeholder={copy.searchPlaceholder}
                aria-label={copy.searchLabel}
              />
              {filters.query && (
                <button type="button" className="btn btn--ghost btn--sm btn--icon" onClick={() => update({ query: "" })} aria-label={copy.clearSearch}>
                  <CloseIcon />
                </button>
              )}
            </label>
            {multiVenue && (
              <SelectMenu
                value={effectiveScope}
                onChange={changeScope}
                options={venueOptions}
                ariaLabel={copy.venueLabel}
                className="ch-select"
              />
            )}
            <SelectMenu
              value={filters.who}
              onChange={(value) => update({ who: value as HistoryWho })}
              options={whoOptions}
              ariaLabel={copy.whoLabel}
              className="ch-select"
            />
            <SelectMenu
              value={filters.period}
              onChange={(value) => update({ period: value as HistoryPeriod })}
              options={periodOptions}
              ariaLabel={copy.periodLabel}
              className="ch-select"
            />
          </div>
        </div>

      )}

      {showFilters && (
        <div className="ch-status-row">
          <p className="ch-total">
            {firstLoad
              ? copy.loading
              : filtered.length > shown.length
                ? fill(copy.shownOf, { shown: shown.length, total: filtered.length })
                : `${filtered.length} ${pluralize(filtered.length, entriesForms, locale)}`}
          </p>
          <div className="ch-actions">
            <span className="ch-updated" aria-live="polite">
              {refreshing && !firstLoad ? copy.refreshing : updatedAt ? fill(copy.updatedAt, { time: formatClock(updatedAt) }) : ""}
            </span>
            <button
              type="button"
              className="btn btn--secondary btn--sm btn--icon ch-icon-btn"
              onClick={retry}
              disabled={refreshing}
              aria-label={copy.refresh}
              title={copy.refresh}
            >
              <span className={refreshing ? "ch-spin" : ""}>
                <RefreshIcon />
              </span>
            </button>
            <button
              type="button"
              className="btn btn--secondary btn--sm ch-icon-btn ch-export"
              onClick={exportCsv}
              disabled={filtered.length === 0}
              title={copy.exportCsvHint}
              aria-label={copy.exportCsvHint}
            >
              <DownloadIcon />
              <span>{copy.exportCsv}</span>
            </button>
          </div>
        </div>
      )}

      {(failedIds.length > 0 && !allFailed) || (requestsFailed && !firstLoad) || (active && hasOlder) || viewerZone !== VENUE_TIME_ZONE ? (
        <div className="ch-notes">
          {failedIds.length > 0 && !allFailed && (
            <p className="ch-note is-warn" role="alert">
              {scopeIds.length > 1
                ? fill(copy.partialError, { venues: failedIds.map((id) => venueTitle(appById.get(id))).join(", ") })
                : updatedAt
                  ? fill(copy.refreshFailed, { time: formatClock(updatedAt) })
                  : copy.errorTitle}{" "}
              <button type="button" className="btn btn--link ch-inline-btn" onClick={retry} disabled={refreshing}>
                {copy.retry}
              </button>
            </p>
          )}
          {requestsFailed && !firstLoad && <p className="ch-note">{copy.requestsUnavailable}</p>}
          {active && hasOlder && <p className="ch-note">{copy.olderNote}</p>}
          {viewerZone !== VENUE_TIME_ZONE && <p className="ch-note">{copy.timezoneNote}</p>}
        </div>
      ) : null}

      {firstLoad ? (
        <div className="owner-section-empty" role="status">
          <span className="owner-inline-spinner" aria-hidden="true" />
          <p>{copy.loading}</p>
        </div>
      ) : allFailed ? (
        <div className="owner-section-empty ch-empty" role="alert">
          <span aria-hidden="true">
            <HistoryIcon />
          </span>
          <h3>{copy.errorTitle}</h3>
          <p>{copy.errorHint}</p>
          <button type="button" className="btn btn--primary btn--md ch-btn" onClick={retry} disabled={refreshing}>
            {copy.retry}
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="owner-section-empty ch-empty">
          <span aria-hidden="true">
            <HistoryIcon />
          </span>
          <h3>{active ? copy.emptyFilteredTitle : copy.emptyTitle}</h3>
          <p>{active ? copy.emptyFilteredHint : copy.emptyHint}</p>
          {active && (
            <button type="button" className="btn btn--secondary btn--md ch-btn" onClick={() => update(DEFAULT_HISTORY_FILTERS)}>
              {copy.resetFilters}
            </button>
          )}
          {hasOlder && (
            <button type="button" className="btn btn--ghost btn--md ch-btn" onClick={() => void loadOlder(scopeIds)} disabled={loadingOlder}>
              {loadingOlder ? copy.loadingOlder : copy.loadOlder}
            </button>
          )}
        </div>
      ) : (
        <div className="ch-groups">
          {groups.map((group) => {
            const heading = dayHeading(group.day);
            return (
              <section key={group.day} className="ch-group" aria-label={heading.relative ? `${heading.relative}, ${heading.date}` : heading.date}>
                <h3 className="ch-group-head">
                  {heading.relative && <strong>{heading.relative}</strong>}
                  <span>{heading.date}</span>
                </h3>
                <ol className="owner-card ch-list">
                  {group.entries.map((entry) => (
                    <li key={entry.id} className={`ch-item tone-${entry.tone}`}>
                      <span className="ch-mark" aria-hidden="true">
                        {CATEGORY_ICONS[entry.category]}
                      </span>
                      <div className="ch-body">
                        <div className="ch-head">
                          <strong className="ch-title">{entry.title}</strong>
                          <time dateTime={new Date(entry.at).toISOString()}>{formatClock(entry.at)}</time>
                        </div>
                        {entry.targetLabel && <p className="ch-target">{entry.targetLabel}</p>}
                        <p className="ch-meta">
                          <span>{entry.actorLabel}</span>
                          {effectiveScope === ALL && <span className="ch-venue">{entry.venueName}</span>}
                          {!entry.known && <code>{fill(copy.actionCode, { code: entry.action })}</code>}
                        </p>

                        {entry.requestRows.length > 0 ? (
                          <div className="ch-request">
                            <div className="ch-request-head">
                              <span>{copy.requestedLabel}</span>
                              {entry.request && (copy.requestStatus as Record<string, string>)[entry.request.status] && (
                                <span className={`ch-pill status-${entry.request.status.toLowerCase()}`}>
                                  {(copy.requestStatus as Record<string, string>)[entry.request.status]}
                                </span>
                              )}
                            </div>
                            <dl>
                              {entry.requestRows.map((row) => (
                                <div key={row.label}>
                                  <dt>{row.label}</dt>
                                  <dd className={row.empty ? "is-empty" : ""}>
                                    <ArrowIcon />
                                    <span>{row.value}</span>
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          </div>
                        ) : entry.changeRows.length > 0 ? (
                          <div className="ch-request ch-changes">
                            {entry.request && (
                              <div className="ch-request-head">
                                <span>
                                  {entry.action === "PROFILE_CHANGE_REQUESTED"
                                    ? copy.requestedLabel
                                    : fill(copy.requestFrom, { date: formatDay(dayKey(Date.parse(entry.request.created_at)), locale, { weekday: false }) })}
                                </span>
                                {entry.action === "PROFILE_CHANGE_REQUESTED" && (copy.requestStatus as Record<string, string>)[entry.request.status] && (
                                  <span className={`ch-pill status-${entry.request.status.toLowerCase()}`}>
                                    {(copy.requestStatus as Record<string, string>)[entry.request.status]}
                                  </span>
                                )}
                              </div>
                            )}
                            <dl>
                              {entry.changeRows.map((row) => (
                                <div key={row.label}>
                                  <dt>{row.label}</dt>
                                  <dd className={row.opaque ? "is-empty" : ""}>
                                    {row.opaque ? (
                                      <span>{copy.changedLabel.toLocaleLowerCase()}</span>
                                    ) : (
                                      <>
                                        {row.before && (
                                          <>
                                            <span className="ch-was">{row.before}</span>
                                            <ArrowIcon />
                                          </>
                                        )}
                                        <span>{row.after}</span>
                                      </>
                                    )}
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          </div>
                        ) : (
                          entry.fieldLabels.length > 0 && (
                            <div className="ch-fields">
                              <span>
                                {entry.request && entry.action !== "PROFILE_CHANGE_REQUESTED"
                                  ? fill(copy.requestFrom, { date: formatDay(dayKey(Date.parse(entry.request.created_at)), locale, { weekday: false }) })
                                  : copy.changedLabel}
                              </span>
                              <ul>
                                {entry.fieldLabels.map((label) => (
                                  <li key={label}>{label}</li>
                                ))}
                              </ul>
                            </div>
                          )
                        )}

                        {entry.photos.length > 0 && (
                          <div className="ch-photos">
                            {entry.photos.map((photo) => (
                              // eslint-disable-next-line @next/next/no-img-element -- venue photos from storage, as in the profile tab
                              <img
                                key={`${photo.url}-${photo.removed}`}
                                className={`ch-photo${photo.removed ? " is-removed" : ""}`}
                                src={photo.url}
                                alt={photo.removed ? copy.photoRemoved : copy.photoAdded}
                                title={photo.removed ? copy.photoRemoved : copy.photoAdded}
                                loading="lazy"
                                // A removed photo is gone from storage: hide the broken image.
                                onError={(event) => {
                                  event.currentTarget.hidden = true;
                                }}
                              />
                            ))}
                          </div>
                        )}

                        {entry.note && (
                          <blockquote className="ch-note-quote">
                            <span>{entry.noteLabel}</span>
                            {entry.note}
                          </blockquote>
                        )}

                        {renderLink(entry)}
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            );
          })}
          {filtered.length > shown.length ? (
            <button type="button" className="btn btn--ghost btn--sm ch-btn ch-more" onClick={() => setVisible((n) => n + PAGE_SIZE)}>
              {fill(copy.showMore, { n: Math.min(PAGE_SIZE, filtered.length - shown.length) })}
            </button>
          ) : (
            hasOlder && (
              <button type="button" className="btn btn--ghost btn--sm ch-btn ch-more" onClick={() => void loadOlder(scopeIds)} disabled={loadingOlder}>
                {loadingOlder ? copy.loadingOlder : copy.loadOlder}
              </button>
            )
          )}
        </div>
      )}
    </section>
  );
}
