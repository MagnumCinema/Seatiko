import { createHash } from 'node:crypto';
import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnEvent } from '@nestjs/event-emitter';
import type { Env } from '../../config/env.schema.js';
import { Clock, formatDbTime, formatTime, venueLocalParts } from '../../core/time/time.js';
import { BATCH_SIZE, recordId, stringField, TwentyClient, type TwentyRecord } from '../../integrations/twenty/twenty.client.js';
import { applyPatch, validPatch } from '../applications/domain/application-rules.js';
import type { ApplicationPatch } from '../../database/schema/restaurant.js';
import { type ApplicationRow, CrmRepository } from './crm.repository.js';
import { onboardingTasks, TASK_PREFIX } from './domain/onboarding-tasks.js';
import { emailValue, isDemoApplication, isDemoGuest, isDemoUser, editLocalized, localizedValue, phoneFromTwenty, phoneValue } from './domain/projection.js';
import { staffTime, shiftHours } from './domain/staff-time.js';
import { roleTitle, workplaces } from './domain/workplace.js';
import { verifyWebhook } from './domain/webhook-signature.js';
import { changeText } from './domain/change-text.js';
import { type CompanyFigures, companyFigures, EMPTY_FIGURES, monthPayload, monthPeriods } from './domain/report-figures.js';
import { VenueReportsService } from '../venue-overview/venue-overview.js';
import { PayrollService } from '../payroll/payroll.service.js';
import { addDays } from '../staff-team/domain/shift-rules.js';

/** Emitted by services after a change the CRM should see; the sync runs shortly after. */
export const SEATIKO_CHANGED = 'seatiko.changed';
const MAX_BACKOFF_MS = 5 * 60_000;
/** Wait before the one retry after a 401 (BACKEND_TASKS №84). */
const TOKEN_RETRY_MS = 1_500;
/** Restaurant reports (30 days, 12 months) are recomputed at most this often; syncs in between reuse them. */
const FIGURES_EVERY_MS = 10 * 60_000;
type PayFigures = { payrollEnabled: boolean; staffWithPay: number; laborPct30d: number | null; lastClosedPayPeriod: string | null; payrollExports: number };

export type CrmStatus = {
  enabled: boolean;
  healthy: boolean;
  running: boolean;
  last_success_at?: string;
  last_error_at?: string;
  last_error?: string;
  /** A stable code for the last error (BACKEND_TASKS №84): crm_token_invalid when Twenty refused the API key. */
  last_error_code?: string;
  /** What to do about it. */
  hint?: string;
  webhook_configured: boolean;
  last_webhook_at?: string;
  /** Rows the last sync could not send (the rest went through). */
  failed_records?: number;
  failures?: CrmFailure[];
};

type CrmKind = 'person' | 'company' | 'reservation' | 'staffShift' | 'eventRequest' | 'venueMonth' | 'changeRequest' | 'supportRequest' | 'lead';
type CrmFailure = { kind: CrmKind; id: string; error: string };
const PLURAL: Record<CrmKind, string> = { person: 'people', company: 'companies', reservation: 'reservations', staffShift: 'staffShifts', eventRequest: 'eventRequests', venueMonth: 'venueMonths', changeRequest: 'changeRequests', supportRequest: 'supportRequests', lead: 'leads' };
/** The field holding the Seatiko id on each CRM object. */
const KEY_FIELD: Record<CrmKind, string> = {
  person: 'seatikoUserId',
  company: 'seatikoId',
  reservation: 'seatikoReservationId',
  staffShift: 'seatikoShiftId',
  eventRequest: 'seatikoInquiryId',
  venueMonth: 'seatikoMonthKey',
  changeRequest: 'seatikoChangeRequestId',
  supportRequest: 'seatikoSupportId',
  lead: 'seatikoPlaceId',
};

const iso = (d: Date) => formatTime(d);

/** The objects an admin may sync one by one (BACKEND_TASKS №84), by the name the console uses. */
export const SYNC_OBJECTS = { people: 'person', companies: 'company', reservations: 'reservation' } as const;
export type SyncObject = keyof typeof SYNC_OBJECTS;

export const TOKEN_HINT =
  'Twenty refused TWENTY_API_KEY (401). Create a new key in Twenty: Settings → APIs & Webhooks → Create key, put it into TWENTY_API_KEY in .env and restart the API (docs/TWENTY_CRM_INTEGRATION.md).';

/** Twenty answered 401: the API key is wrong, revoked or expired (not a passing failure). */
export const isTokenError = (error: unknown) => /returned 401\b/.test(String(error instanceof Error ? error.message : error));

/** A failed CRM call as the admin API reports it. */
export class CrmSyncError extends Error {
  constructor(
    readonly code: 'crm_token_invalid' | 'crm_sync_failed',
    message: string,
  ) {
    super(message);
  }
}

/** A change our own API key made (Twenty marks its source API): not a person's edit. */
function isEcho(data: TwentyRecord | undefined): boolean {
  const source = ['updatedBy', 'createdBy'].map((k) => (data?.[k] as TwentyRecord | undefined)?.source).find((v) => typeof v === 'string') as string | undefined;
  return source?.toUpperCase() === 'API';
}
const userUpdatedAt = (u: { updatedAt: string; createdAt: string }) => formatDbTime(u.updatedAt || u.createdAt);

/**
 * Mirrors Seatiko into Twenty CRM (people, restaurant companies, reservations,
 * onboarding tasks, kanban and dashboard) and applies allowed CRM edits back.
 * Better than the Go loop: a change triggers a sync within seconds, a failing CRM
 * gets exponential backoff, the status keeps the last error.
 */
@Injectable()
export class CrmService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(CrmService.name);
  private readonly client?: TwentyClient;
  private readonly webhookSecret: string;
  private readonly intervalMs: number;
  private schemaReady = false;
  private running?: Promise<void>;
  private timer?: NodeJS.Timeout;
  private debounce?: NodeJS.Timeout;
  private failures = 0;
  private tasksAt = 0;
  private figures?: { at: number; byApp: Map<string, CompanyFigures & PayFigures>; months: Array<{ appId: string; key: string; payload: TwentyRecord }> };
  private readonly bootstrapped = new Set<CrmKind>();
  private runFailures: CrmFailure[] = [];
  private readonly state: CrmStatus;
  readonly publicUrl: string;

  constructor(
    private readonly repo: CrmRepository,
    private readonly clock: Clock,
    private readonly reports: VenueReportsService,
    private readonly payroll: PayrollService,
    config: ConfigService<Env, true>,
  ) {
    const key = config.get('TWENTY_API_KEY', { infer: true }) ?? '';
    const base = config.get('TWENTY_BASE_URL', { infer: true }) ?? '';
    if (key && base) this.client = new TwentyClient(base, key);
    this.webhookSecret = config.get('TWENTY_WEBHOOK_SECRET', { infer: true }) ?? '';
    this.intervalMs = config.get('TWENTY_SYNC_INTERVAL_SECONDS', { infer: true }) * 1000;
    this.publicUrl = config.get('TWENTY_PUBLIC_URL', { infer: true }) ?? '';
    this.state = { enabled: Boolean(this.client), healthy: false, running: false, webhook_configured: Boolean(this.webhookSecret) };
  }

  get enabled(): boolean {
    return Boolean(this.client);
  }

  status(): CrmStatus {
    return { ...this.state };
  }

  onApplicationBootstrap(): void {
    if (!this.client) {
      this.logger.log('Twenty CRM synchronization disabled: TWENTY_API_KEY is empty');
      return;
    }
    this.logger.log('Twenty CRM synchronization enabled');
    this.schedule(0);
  }

  onModuleDestroy(): void {
    clearTimeout(this.timer);
    clearTimeout(this.debounce);
  }

  /** Next run: the interval when healthy, doubling up to 5 min after failures. */
  private schedule(delay = this.failures ? Math.min(MAX_BACKOFF_MS, this.intervalMs * 2 ** this.failures) : this.intervalMs): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.reconcile().catch(() => undefined).finally(() => this.schedule()), delay);
    this.timer.unref();
  }

  /** A change in Seatiko: sync in about two seconds (several changes are batched). */
  @OnEvent(SEATIKO_CHANGED)
  trigger(): void {
    if (!this.client) return;
    clearTimeout(this.debounce);
    this.debounce = setTimeout(() => void this.reconcile().catch(() => undefined), 2_000);
    this.debounce.unref();
  }

  /** One reconciliation at a time; a call during a run waits for it and runs again. `full` sends every row again. */
  async reconcile(opts: { full?: boolean } = {}): Promise<void> {
    if (!this.client) throw new Error('Twenty CRM integration is disabled');
    if (opts.full) await this.repo.invalidateAll();
    while (this.running) await this.running.catch(() => undefined);
    this.running = this.run(this.client);
    try {
      await this.running;
    } finally {
      this.running = undefined;
    }
  }

  private async run(client: TwentyClient): Promise<void> {
    this.state.running = true;
    try {
      try {
        await this.sync(client);
      } catch (error) {
        // One 401 may be a token being rotated or a restarting CRM: try once more before calling the key bad.
        if (!isTokenError(error)) throw error;
        await new Promise((resolve) => setTimeout(resolve, TOKEN_RETRY_MS));
        await this.sync(client);
      }
      this.failures = 0;
      Object.assign(this.state, { healthy: true, last_success_at: iso(this.clock.now()), last_error: undefined, last_error_code: undefined, hint: undefined });
    } catch (error) {
      this.failures++;
      const token = isTokenError(error);
      Object.assign(this.state, {
        healthy: false,
        last_error: String(error instanceof Error ? error.message : error).slice(0, 500),
        last_error_at: iso(this.clock.now()),
        last_error_code: token ? 'crm_token_invalid' : 'crm_sync_failed',
        hint: token ? TOKEN_HINT : undefined,
      });
      this.logger.warn(`Twenty CRM reconciliation failed: ${this.state.last_error}`);
      throw new CrmSyncError(token ? 'crm_token_invalid' : 'crm_sync_failed', this.state.last_error ?? '');
    } finally {
      this.state.running = false;
    }
  }

  /**
   * Sends one Seatiko object to the CRM again (BACKEND_TASKS №84): its link forgets the last payload
   * and an incremental sync runs, so only it (and whatever else changed) is sent. Returns its Twenty id,
   * or why it is not there: `not_in_crm` (the CRM keeps only some objects: real restaurants, people the
   * team works with, their bookings) or the error Twenty gave for it.
   */
  async syncOne(object: SyncObject, seatikoId: string): Promise<{ twentyId: string | null; error?: string; syncedAt?: string }> {
    if (!this.client) throw new Error('Twenty CRM integration is disabled');
    const kind = SYNC_OBJECTS[object];
    await this.repo.invalidateOne(kind, seatikoId);
    await this.reconcile();
    const failure = this.runFailures.find((f) => f.kind === kind && f.id === seatikoId);
    if (failure) return { twentyId: null, error: failure.error };
    const link = await this.repo.link(kind, seatikoId);
    return link ? { twentyId: link.twentyId, syncedAt: formatDbTime(link.syncedAt) } : { twentyId: null, error: 'not_in_crm' };
  }

  private async sync(client: TwentyClient): Promise<void> {
    // The Seatiko Twenty app (crm-app/) owns the schema; without it the sync would write nowhere.
    if (!this.schemaReady) {
      await client.checkSchema();
      this.schemaReady = true;
    }
    this.runFailures = [];
    const [users, apps, activities, cityRows, bookings, staff, shifts, inquiries, roleNames, changeRows, approvedChanges, supportRows, places] = await Promise.all([
      this.repo.users(),
      this.repo.applications(),
      this.repo.activities(),
      this.repo.cities(),
      this.repo.reservations(),
      this.repo.staff(),
      this.repo.shifts(),
      this.repo.eventInquiries(),
      this.repo.roleNames(),
      this.repo.changeRequests(),
      this.repo.approvedChanges(),
      this.repo.supportRequests(),
      this.repo.openPlaces(),
    ]);
    const userById = new Map(users.map((u) => [u.id, u]));
    const cityName = new Map(cityRows.map((c) => [c.id, c.name.ro]));
    const realApps = apps.filter((a) => !isDemoApplication(a.id));
    // A restaurant that is not published yet is its application: its staff, shifts and requests
    // point at the application id; after publishing, at the venue id.
    const appOfVenue = new Map<string, ApplicationRow>();
    for (const a of realApps) {
      appOfVenue.set(a.id, a);
      if (a.venueId) appOfVenue.set(a.venueId, a);
    }

    // Figures shown on companies and people.
    const p = venueLocalParts(this.clock.now());
    const today = `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
    const { byStaff, venueHoursThisWeek } = staffTime(shifts, today);
    const stats = await this.repo.venueStats([...appOfVenue.keys()]);
    const figures = await this.reportFigures(realApps, today);

    // 1. Restaurants.
    const companyIds = await this.push(
      client,
      'company',
      realApps.map((a) => {
        const ids = [a.id, a.venueId].filter((x): x is string => Boolean(x));
        const total = (k: 'tables' | 'seats' | 'menuItems') => ids.reduce((n, id) => n + (stats.get(id)?.[k] ?? 0), 0);
        // A report that failed this time leaves the CRM's figures as they were.
        const report = figures.byApp.get(a.id) ?? (a.venueId ? {} : EMPTY_FIGURES);
        const pendingChanges = changeRows.filter((c) => c.applicationId === a.id && c.status === 'PENDING').length;
        return {
          seatikoId: a.id,
          payload: {
            ...this.companyPayload(a, cityName.get(a.cityId) ?? ''),
            staffCount: staff.filter((m) => m.status === 'ACTIVE' && ids.includes(m.venueId)).length,
            staffHoursThisWeek: Math.round(ids.reduce((n, id) => n + (venueHoursThisWeek.get(id) ?? 0), 0) * 100) / 100,
            tablesCount: total('tables'),
            seatsCount: total('seats'),
            menuItemsCount: total('menuItems'),
            ...report,
            pendingChangeRequests: pendingChanges,
          },
        };
      }),
    );

    // 2. People: owners and staff of real restaurants, and guests who booked or asked for a banquet there
    // (not every guest account: the CRM keeps only people the team works with). Already linked
    // people stay, so a deleted account's anonymised data reaches the CRM.
    const linkedPeople = await this.repo.links('person');
    const wanted = new Set<string>();
    for (const a of realApps) wanted.add(a.ownerUserId);
    for (const m of staff) if (m.userId && m.status === 'ACTIVE' && appOfVenue.has(m.venueId)) wanted.add(m.userId);
    for (const { r } of bookings) if (appOfVenue.has(r.venueId) && !isDemoGuest(r.userId)) wanted.add(r.userId);
    for (const q of inquiries) if (appOfVenue.has(q.venueId) && !isDemoGuest(q.userId)) wanted.add(q.userId);
    for (const s of supportRows) if (s.userId && !isDemoGuest(s.userId)) wanted.add(s.userId);
    for (const id of linkedPeople.keys()) wanted.add(id);
    const workplace = workplaces(realApps, staff, roleNames);
    const hoursByUser = new Map<string, { shiftsThisWeek: number; hoursThisWeek: number; hoursThisMonth: number }>();
    for (const m of staff) {
      if (!m.userId) continue;
      const t = byStaff.get(m.id) ?? { shiftsThisWeek: 0, hoursThisWeek: 0, hoursThisMonth: 0 };
      const sum = hoursByUser.get(m.userId) ?? { shiftsThisWeek: 0, hoursThisWeek: 0, hoursThisMonth: 0 };
      hoursByUser.set(m.userId, {
        shiftsThisWeek: sum.shiftsThisWeek + t.shiftsThisWeek,
        hoursThisWeek: Math.round((sum.hoursThisWeek + t.hoursThisWeek) * 100) / 100,
        hoursThisMonth: Math.round((sum.hoursThisMonth + t.hoursThisMonth) * 100) / 100,
      });
    }
    const personIds = await this.push(
      client,
      'person',
      users
        .filter((u) => wanted.has(u.id) && u.role !== 'admin' && !isDemoUser(u.id))
        .map((u) => {
          const place = workplace.get(u.id);
          return {
            seatikoId: u.id,
            payload: {
              name: { firstName: u.firstName, lastName: u.lastName },
              emails: emailValue(u.email),
              phones: phoneValue(u.phone),
              seatikoUserId: u.id,
              seatikoRole: u.role.toUpperCase(),
              seatikoLocale: u.locale,
              seatikoUpdatedAt: userUpdatedAt(u),
              // Where they work; a staff member who lost access is unlinked, a title the team typed for others stays.
              ...(place
                ? { companyId: companyIds.get(place.applicationId) ?? null, jobTitle: place.jobTitle }
                : u.role === 'staff'
                  ? { companyId: null, jobTitle: '' }
                  : {}),
              ...hoursByUser.get(u.id),
            },
          };
        }),
    );

    // 3. Bookings of real restaurants.
    const appByVenue = new Map(realApps.filter((a) => a.venueId).map((a) => [a.venueId!, a]));
    const reservationIds = await this.push(
      client,
      'reservation',
      bookings.flatMap(({ r, tableNumber }) => {
        const app = appByVenue.get(r.venueId);
        const guest = userById.get(r.userId);
        if (!app || !guest || isDemoGuest(r.userId)) return [];
        return [
          {
            seatikoId: r.id,
            payload: {
              name: `${r.id.slice(0, 8)} · table ${tableNumber ?? 0}`,
              seatikoReservationId: r.id,
              seatikoUserId: r.userId,
              seatikoVenueId: r.venueId,
              seatikoTableId: r.tableId,
              seatikoUpdatedAt: formatDbTime(r.updatedAt || r.createdAt),
              reservedFor: formatDbTime(r.reservedFor),
              guests: r.guests,
              tableNumber: tableNumber ?? 0,
              guestEmail: emailValue(guest.email),
              bookingStatus: r.status,
              source: r.source || 'WEB',
              restaurantId: companyIds.get(app.id) ?? null,
              guestId: personIds.get(r.userId) ?? null,
            },
          },
        ];
      }),
    );

    // 4. Shifts (planned on the site; removed ones go from the CRM too).
    const memberById = new Map(staff.map((m) => [m.id, m]));
    await this.push(
      client,
      'staffShift',
      shifts.flatMap((sh) => {
        const app = appOfVenue.get(sh.venueId);
        if (!app) return [];
        const member = memberById.get(sh.staffId);
        const role = sh.role || member?.role || 'waiter';
        return [
          {
            seatikoId: sh.id,
            payload: {
              name: `${sh.staffName || member?.name || 'Сотрудник'} · ${sh.date} ${sh.startTime}–${sh.endTime}`,
              seatikoShiftId: sh.id,
              seatikoUpdatedAt: formatDbTime(sh.updatedAt || sh.createdAt),
              shiftDate: sh.date,
              startTime: sh.startTime,
              endTime: sh.endTime,
              hours: shiftHours(sh.startTime, sh.endTime),
              note: sh.note,
              reason: sh.reason,
              roleName: roleTitle(role, roleNames.get(`${sh.venueId}\u0000${role}`)),
              shiftStatus: sh.status,
              employeeId: (member?.userId && personIds.get(member.userId)) || null,
              restaurantId: companyIds.get(app.id) ?? null,
            },
          },
        ];
      }),
      { deleteMissing: true },
    );

    // 5. Banquet requests (their status is managed in the CRM and comes back by webhook).
    await this.push(
      client,
      'eventRequest',
      inquiries.flatMap((q) => {
        const app = appOfVenue.get(q.venueId);
        if (!app || isDemoGuest(q.userId)) return [];
        const guest = userById.get(q.userId);
        return [
          {
            seatikoId: q.id,
            payload: {
              name: `${q.eventType || 'Банкет'} · ${q.guestCount} гостей · ${formatDbTime(q.preferredDate).slice(0, 10)}`,
              seatikoInquiryId: q.id,
              seatikoUpdatedAt: formatDbTime(q.updatedAt || q.createdAt),
              eventType: q.eventType,
              guests: q.guestCount,
              preferredDate: formatDbTime(q.preferredDate),
              contactMethod: q.contactMethod,
              contactName: q.contactName,
              contactPhone: q.contactPhone,
              notes: q.notes,
              requestStatus: q.status,
              guestId: guest && !guest.deletedAt ? (personIds.get(guest.id) ?? null) : null,
              restaurantId: companyIds.get(app.id) ?? null,
            },
          },
        ];
      }),
      { deleteMissing: true },
    );

    // 6. Profile change requests: the moderation queue (TWENTY_PLAN T3). A pending request shows what
    // it would change now; an approved one what it changed (journal); others what was asked.
    const appById = new Map(realApps.map((a) => [a.id, a]));
    await this.push(
      client,
      'changeRequest',
      changeRows.flatMap((c) => {
        const app = appById.get(c.applicationId);
        if (!app) return [];
        const changes = c.status === 'APPROVED' ? (approvedChanges.get(c.id) ?? []) : applyPatch(app, c.patch).changes;
        return [
          {
            seatikoId: c.id,
            payload: {
              name: `${localizedValue(app.name)} · ${formatDbTime(c.createdAt).slice(0, 10)}`,
              seatikoChangeRequestId: c.id,
              requestStatus: c.status,
              changesText: changeText(changes),
              photosAdded: (c.patch.add_photos ?? []).join('\n'),
              photosRemoved: (c.patch.remove_photos ?? []).join('\n'),
              submittedAt: formatDbTime(c.createdAt),
              reviewedAt: c.reviewedAt ? formatDbTime(c.reviewedAt) : null,
              reviewNote: c.note,
              restaurantId: companyIds.get(c.applicationId) ?? null,
            },
          },
        ];
      }),
      { deleteMissing: true },
    );

    // 7. Support requests (TWENTY_PLAN T4): the team sets the status in the CRM, it comes back by webhook.
    const supportTopics: Record<string, string> = { BOOKING: 'Бронь', COMPLAINT: 'Жалоба', VENUE: 'Заведение', ACCOUNT: 'Аккаунт', OTHER: 'Другое' };
    await this.push(
      client,
      'supportRequest',
      supportRows.map((s) => {
        const app = s.venueId ? appOfVenue.get(s.venueId) : undefined;
        return {
          seatikoId: s.id,
          payload: {
            name: `${supportTopics[s.topic] ?? s.topic} · ${s.email}`,
            seatikoSupportId: s.id,
            topic: s.topic,
            supportStatus: s.status,
            message: s.message,
            contactEmail: emailValue(s.email),
            contactName: s.name,
            pageUrl: s.pageUrl,
            submittedAt: formatDbTime(s.createdAt),
            resolvedAt: s.resolvedAt ? formatDbTime(s.resolvedAt) : null,
            personId: s.userId ? (personIds.get(s.userId) ?? null) : null,
            restaurantId: app ? (companyIds.get(app.id) ?? null) : null,
            reservationId: s.reservationId ? (reservationIds.get(s.reservationId) ?? null) : null,
          },
        };
      }),
    );

    // 8. Leads: open places not yet with Seatiko (TWENTY_PLAN T5). The stage is the sales team's: it is
    // sent only when the place became a partner (SIGNED); otherwise the CRM's default and edits stay.
    await this.push(
      client,
      'lead',
      places.map((p) => {
        const app = p.venueId ? appOfVenue.get(p.venueId) : undefined;
        return {
          seatikoId: p.id,
          payload: {
            name: localizedValue(p.name) || p.id,
            seatikoPlaceId: p.id,
            placeCategory: p.category.toUpperCase(),
            cuisine: p.cuisine.join(', '),
            placeAddress: localizedValue(p.address),
            phones: phoneValue(p.phone),
            website: p.website,
            openingHours: p.openingHours,
            latitude: p.lat,
            longitude: p.lng,
            sources: p.sources.join(', '),
            isPartner: Boolean(p.venueId),
            restaurantId: app ? (companyIds.get(app.id) ?? null) : null,
            ...(p.venueId ? { leadStage: 'SIGNED' } : {}),
          },
        };
      }),
      { deleteMissing: true },
    );

    // 9. Restaurant months (12 months of each published restaurant), from the same reports.
    await this.push(
      client,
      'venueMonth',
      figures.months.map((m) => ({ seatikoId: m.key, payload: { ...m.payload, seatikoMonthKey: m.key, restaurantId: companyIds.get(m.appId) ?? null } })),
      { deleteMissing: figures.complete },
    );

    // 10. Onboarding tasks (a few records; listed at most once a minute).
    if (this.clock.now().getTime() - this.tasksAt >= 60_000) {
      await this.syncTasks(client, realApps, companyIds, activities);
      this.tasksAt = this.clock.now().getTime();
    }
    this.state.failed_records = this.runFailures.length;
    this.state.failures = this.runFailures.slice(0, 20);
  }

  /**
   * Sends the rows of one kind whose projection changed since Twenty last accepted it, in batches;
   * returns Seatiko id → Twenty id. A kind without links yet is first matched with the records the
   * CRM already has (by the Seatiko id field). A batch Twenty rejects is retried row by row, and a
   * row that still fails is reported and skipped — it does not stop the sync.
   */
  private async push(client: TwentyClient, kind: CrmKind, rows: Array<{ seatikoId: string; payload: TwentyRecord }>, opts: { deleteMissing?: boolean } = {}): Promise<Map<string, string>> {
    const plural = PLURAL[kind];
    let links = await this.repo.links(kind);
    if (!links.size && !this.bootstrapped.has(kind)) {
      const existing = (await client.listAll(plural))
        .map((rec) => ({ seatikoId: stringField(rec, KEY_FIELD[kind]), twentyId: recordId(rec), hash: '' }))
        .filter((l) => l.seatikoId && l.twentyId);
      await this.repo.saveLinks(kind, existing);
      links = await this.repo.links(kind);
    }
    this.bootstrapped.add(kind);

    const ids = new Map([...links].map(([seatikoId, l]) => [seatikoId, l.twentyId]));
    const changed = rows
      .map((row) => ({ ...row, hash: createHash('sha1').update(JSON.stringify(row.payload)).digest('hex') }))
      .filter((row) => links.get(row.seatikoId)?.hash !== row.hash);
    const send = async (batch: typeof changed) => {
      const stored = await client.batchUpsert(
        plural,
        batch.map((row) => ({ ...(ids.has(row.seatikoId) ? { id: ids.get(row.seatikoId) } : {}), ...row.payload })),
      );
      const byKey = new Map(stored.map((rec) => [stringField(rec, KEY_FIELD[kind]), recordId(rec)]));
      const saved = batch.flatMap((row) => {
        const twentyId = byKey.get(row.seatikoId) || ids.get(row.seatikoId);
        return twentyId ? [{ seatikoId: row.seatikoId, twentyId, hash: row.hash }] : [];
      });
      for (const l of saved) ids.set(l.seatikoId, l.twentyId);
      await this.repo.saveLinks(kind, saved);
    };
    for (let i = 0; i < changed.length; i += BATCH_SIZE) {
      const batch = changed.slice(i, i + BATCH_SIZE);
      try {
        await send(batch);
      } catch (error) {
        if (batch.length === 1) {
          this.fail(kind, batch[0].seatikoId, error);
          continue;
        }
        for (const row of batch) {
          try {
            await send([row]);
          } catch (rowError) {
            this.fail(kind, row.seatikoId, rowError);
          }
        }
      }
    }

    if (opts.deleteMissing) {
      const keep = new Set(rows.map((r) => r.seatikoId));
      const gone = [...links.keys()].filter((id) => !keep.has(id));
      for (const seatikoId of gone) {
        try {
          await client.delete(plural, links.get(seatikoId)!.twentyId);
        } catch (error) {
          // Already deleted in the CRM: nothing to keep.
          if (!/returned 404/.test(String(error))) {
            this.fail(kind, seatikoId, error);
            continue;
          }
        }
        ids.delete(seatikoId);
      }
      await this.repo.dropLinks(kind, gone.filter((id) => !ids.has(id)));
    }
    return ids;
  }

  /**
   * The 30-day and 12-month reports of published restaurants (the cabinet's period report, №45),
   * recomputed every FIGURES_EVERY_MS. `complete` is false when a restaurant's report failed, so its
   * months are not deleted from the CRM.
   */
  private async reportFigures(apps: ApplicationRow[], today: string) {
    const now = this.clock.now().getTime();
    if (this.figures && now - this.figures.at < FIGURES_EVERY_MS) return { ...this.figures, complete: true };
    const byApp = new Map<string, CompanyFigures & PayFigures>();
    const pay = await this.repo.payrollStats(apps.flatMap((a) => (a.venueId ? [a.venueId] : [])));
    const months: Array<{ appId: string; key: string; payload: TwentyRecord }> = [];
    const periods = monthPeriods(today);
    let complete = true;
    for (const a of apps) {
      if (!a.venueId) continue;
      try {
        const [last30, near] = await Promise.all([this.reports.build(a.venueId, {}), this.reports.build(a.venueId, { from: today, to: addDays(today, 1) })]);
        const rows = [];
        for (const m of periods) rows.push({ appId: a.id, key: `${a.venueId}:${m.key}`, payload: monthPayload(await this.reports.build(a.venueId, m), m, localizedValue(a.name)) });
        // Pay aggregates only (BACKEND_TASKS №78): no names or amounts per person leave Seatiko.
        const stats = pay.get(a.venueId) ?? { rules: 0, lastClosed: null, exports: 0 };
        const labor = stats.rules ? await this.payroll.computeFor(a.venueId, addDays(today, -29), today) : undefined;
        byApp.set(a.id, {
          ...companyFigures(last30, near),
          payrollEnabled: stats.rules > 0,
          staffWithPay: labor ? labor.lines.filter((l) => l.pay_type).length : 0,
          laborPct30d: labor?.finance.labor_pct === null || labor === undefined ? null : Math.round(labor.finance.labor_pct * 1000) / 10,
          lastClosedPayPeriod: stats.lastClosed,
          payrollExports: stats.exports,
        });
        months.push(...rows);
      } catch (error) {
        complete = false;
        this.fail('company', a.id, error);
      }
    }
    this.figures = { at: now, byApp, months };
    return { ...this.figures, complete };
  }

  private fail(kind: CrmKind, seatikoId: string, error: unknown) {
    const message = String(error instanceof Error ? error.message : error).slice(0, 300);
    this.runFailures.push({ kind, id: seatikoId, error: message });
    this.logger.warn(`Twenty CRM: ${kind} ${seatikoId} skipped: ${message}`);
  }

  private companyPayload(a: ApplicationRow, city: string): TwentyRecord {
    return {
      name: localizedValue(a.name),
      seatikoId: a.id,
      restaurantStatus: a.status,
      restaurantDescription: localizedValue(a.description),
      cuisine: a.cuisine.join(', '),
      openingHours: a.hoursText,
      averageCheckMdl: a.averageCheck,
      restaurantPhones: phoneValue(a.phone),
      restaurantEmails: emailValue(a.email),
      latitude: a.lat,
      longitude: a.lng,
      cityId: a.cityId,
      cityName: city || a.cityId,
      submittedAt: a.submittedAt ? formatDbTime(a.submittedAt) : null,
      priceLevel: a.priceLevel,
      photoUrls: JSON.stringify(a.photoUrls),
      rejectReason: a.rejectReason,
      seatikoUpdatedAt: formatDbTime(a.updatedAt),
      address: { addressStreet1: localizedValue(a.address), addressCity: city, addressCountry: 'MD', addressLat: a.lat, addressLng: a.lng },
      venueId: a.venueId ?? '',
      ...(a.website ? { domainName: { primaryLinkUrl: a.website, primaryLinkLabel: a.website, secondaryLinks: [] } } : {}),
    };
  }

  /** Owns only tasks with our automation key; people's notes, assignees and manual completions stay. */
  private async syncTasks(client: TwentyClient, apps: ApplicationRow[], companyIds: Map<string, string>, activities: Array<{ applicationId: string; action: string; createdAt: string }>) {
    const existing = new Map<string, TwentyRecord>();
    for (const t of await client.listAll('tasks')) {
      const key = stringField(t, 'seatikoTaskKey');
      if (!key.startsWith(TASK_PREFIX) || !stringField(t, 'seatikoApplicationId')) continue;
      if (existing.has(key)) throw new Error(`Twenty conflict: multiple tasks have Seatiko key "${key}"`);
      existing.set(key, t);
    }
    const now = this.clock.now();
    const desired = new Map(
      apps
        .filter((a) => companyIds.has(a.id))
        .flatMap((a) => onboardingTasks(a, activities.filter((e) => e.applicationId === a.id), now))
        .map((t) => [t.key, t]),
    );
    const targets = desired.size ? await client.listAll('taskTargets') : [];
    for (const key of [...desired.keys()].sort()) {
      const task = desired.get(key)!;
      const rec = existing.get(key);
      let id = recordId(rec);
      if (!rec) {
        id = await client.create('tasks', {
          title: task.title,
          bodyV2: { markdown: task.description },
          dueAt: formatTime(task.dueAt),
          status: 'TODO',
          seatikoTaskKey: task.key,
          seatikoApplicationId: task.applicationId,
          seatikoAutoResolved: false,
        });
      } else if (rec.seatikoAutoResolved === true) {
        await client.update('tasks', id, { seatikoAutoResolved: false, ...(stringField(rec, 'status') === 'DONE' ? { status: 'TODO' } : {}) });
      }
      const companyId = companyIds.get(task.applicationId)!;
      if (!targets.some((t) => stringField(t, 'taskId') === id && stringField(t, 'targetCompanyId') === companyId)) {
        await client.create('taskTargets', { taskId: id, targetCompanyId: companyId });
      }
    }
    for (const [key, t] of existing) {
      if (desired.has(key) || stringField(t, 'status') === 'DONE') continue;
      await client.update('tasks', recordId(t), { status: 'DONE', seatikoAutoResolved: true });
    }
  }

  /**
   * A signed Twenty webhook: contact edits, descriptive restaurant fields and banquet status come
   * back to Seatiko; changes made by our own API calls are ignored.
   */
  async webhook(raw: Buffer, signature: string, timestamp: string): Promise<{ ok: true; applied: boolean } | { ok: false; reason: string }> {
    const invalid = verifyWebhook(this.webhookSecret, timestamp, signature, raw);
    if (invalid) return { ok: false, reason: invalid };
    let event: { event?: string; eventName?: string; data?: TwentyRecord; record?: TwentyRecord; updatedFields?: string[] };
    try {
      event = JSON.parse(raw.toString('utf8'));
    } catch {
      return { ok: false, reason: 'decode Twenty webhook' };
    }
    // A person edited the record in the CRM: the next sync sends Seatiko's values again — protected and
    // rejected fields come back, allowed edits arrive normalised. Our own writes echo back and are left alone.
    const data = event.data && Object.keys(event.data).length ? event.data : event.record;
    const restore = async () => {
      this.state.last_webhook_at = iso(this.clock.now());
      if (!isEcho(data) && typeof data?.id === 'string') {
        await this.repo.invalidateLink(data.id);
        this.trigger();
      }
    };
    let applied: boolean;
    try {
      applied = await this.applyEvent(event);
    } catch (error) {
      // The reason the edit was refused matters more than a second failure here: keep it.
      await restore().catch((second: unknown) => this.logger.warn(`Twenty CRM: link of ${String(data?.id)} not invalidated: ${String(second)}`));
      throw error;
    }
    await restore();
    return { ok: true, applied };
  }

  /**
   * An edit counts only from the record the sync created for that Seatiko id: whoever retypes the id
   * field on another record cannot edit someone else.
   */
  private async isLinked(kind: CrmKind, seatikoId: string, record: TwentyRecord): Promise<boolean> {
    // Taken before the lookup: the sync may finish while the lookup is still on its way back.
    const running = this.running;
    let link = await this.repo.link(kind, seatikoId);
    // Twenty can report an edit of a record the running sync has just created and not yet linked:
    // wait for that sync to save its links before judging.
    if (!link && running) {
      await running.catch(() => undefined);
      link = await this.repo.link(kind, seatikoId);
    }
    return Boolean(link) && link!.twentyId === record.id;
  }

  private async applyEvent(event: { event?: string; eventName?: string; data?: TwentyRecord; record?: TwentyRecord; updatedFields?: string[] }): Promise<boolean> {
    let data = event.data && Object.keys(event.data).length ? event.data : (event.record ?? {});
    const name = event.event || event.eventName || '';
    if (isEcho(data)) return false;
    const text = (r: TwentyRecord | undefined, k: string) => (typeof r?.[k] === 'string' ? (r[k] as string) : '');
    const num = (k: string) => (typeof data[k] === 'number' ? (data[k] as number) : undefined);
    const now = this.clock.now().toISOString();

    if (name === 'person.updated') {
      const userId = text(data, 'seatikoUserId');
      if (!userId || !(await this.isLinked('person', userId, data))) return false;
      const nm = data.name as TwentyRecord | undefined;
      const result = await this.repo.updateUserFromCrm(
        userId,
        { firstName: text(nm, 'firstName'), lastName: text(nm, 'lastName'), phone: phoneFromTwenty(data.phones as TwentyRecord), locale: text(data, 'seatikoLocale') },
        now,
      );
      return result === 'ok';
    }

    if (name === 'company.updated') {
      const appId = text(data, 'seatikoId');
      if (!appId || !(await this.isLinked('company', appId, data))) return false;
      if (event.updatedFields) {
        // Whole records arrive: import only changed editable fields, so a kanban drag cannot rewrite translations.
        const editable = ['name', 'restaurantDescription', 'cuisine', 'openingHours', 'restaurantPhones', 'restaurantEmails', 'domainName', 'cityId', 'latitude', 'longitude', 'priceLevel', 'averageCheckMdl', 'address'];
        data = Object.fromEntries(event.updatedFields.filter((f) => editable.includes(f) && f in data).map((f) => [f, data[f]]));
        if (!Object.keys(data).length) {
          this.trigger(); // restore protected lifecycle fields
          return false;
        }
      }
      const app = await this.repo.application(appId);
      if (!app) return false;
      const patch: ApplicationPatch = {};
      if (text(data, 'name').trim()) patch.name = editLocalized(app.name, text(data, 'name').trim());
      if (text(data, 'restaurantDescription')) patch.description = editLocalized(app.description, text(data, 'restaurantDescription'));
      if (text(data, 'cuisine')) patch.cuisine = text(data, 'cuisine').split(',').map((s) => s.trim());
      if (text(data, 'openingHours')) patch.hours_text = text(data, 'openingHours');
      if (phoneFromTwenty(data.restaurantPhones as TwentyRecord)) patch.phone = phoneFromTwenty(data.restaurantPhones as TwentyRecord);
      if (text(data.restaurantEmails as TwentyRecord, 'primaryEmail')) patch.email = text(data.restaurantEmails as TwentyRecord, 'primaryEmail');
      if (text(data.domainName as TwentyRecord, 'primaryLinkUrl')) patch.website = text(data.domainName as TwentyRecord, 'primaryLinkUrl');
      if (text(data, 'cityId')) patch.city_id = text(data, 'cityId');
      if (num('latitude') !== undefined) patch.lat = num('latitude');
      if (num('longitude') !== undefined) patch.lng = num('longitude');
      if (num('priceLevel') !== undefined) patch.price_level = Math.trunc(num('priceLevel')!);
      if (num('averageCheckMdl') !== undefined) patch.average_check = Math.trunc(num('averageCheckMdl')!);
      if (text(data.address as TwentyRecord, 'addressStreet1')) patch.address = editLocalized(app.address, text(data.address as TwentyRecord, 'addressStreet1'));
      const cityIds = new Set((await this.repo.cities()).map((c) => c.id));
      if (!validPatch(patch, app, (c) => cityIds.has(c))) throw new Error('invalid_fields');
      const { next, changed, changes } = applyPatch(app, patch);
      if (changed.length) await this.repo.updateApplicationFromCrm(appId, next, changed, changes, now);
      this.trigger();
      return true;
    }

    if (name === 'supportRequest.updated') {
      const id = text(data, 'seatikoSupportId');
      const status = text(data, 'supportStatus');
      if (!id || !status || !(await this.isLinked('supportRequest', id, data))) return false;
      if (!['NEW', 'IN_PROGRESS', 'RESOLVED'].includes(status)) throw new Error('invalid_status');
      const result = await this.repo.setSupportStatusFromCrm(id, status, now);
      if (result === 'ok') this.trigger();
      return result === 'ok';
    }

    if (name === 'eventRequest.updated') {
      const id = text(data, 'seatikoInquiryId');
      const status = text(data, 'requestStatus');
      if (!id || !status || !(await this.isLinked('eventRequest', id, data))) return false;
      if (!['PENDING', 'CONTACTED', 'CONFIRMED'].includes(status)) throw new Error('invalid_status');
      const result = await this.repo.setInquiryStatusFromCrm(id, status, now);
      if (result === 'ok') this.trigger();
      return result === 'ok';
    }

    // Shifts are planned on the site, bookings change through the CRM app's buttons (the booking
    // service, TWENTY_PLAN T3): put back whatever was edited in the CRM.
    if (name === 'staffShift.updated' || name === 'reservation.updated') {
      this.trigger();
      return false;
    }
    return false;
  }
}
