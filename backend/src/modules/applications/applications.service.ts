import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors/domain-error.js';
import { randomQr } from '../../core/qr/qr-token.js';
import { Clock, formatDbTime } from '../../core/time/time.js';
import type { LocalizedString } from '../../database/schema/columns.js';
import type { ApplicationPatch } from '../../database/schema/restaurant.js';
import { photoJpeg } from '../../integrations/storage/image.js';
import { MediaStorage } from '../../integrations/storage/media-storage.js';
import { AccountsService } from '../accounts/accounts.service.js';
import { CatalogService } from '../catalog/catalog.service.js';
import type { ModerationEvent } from '../notifications/moderation-mail.js';
import { OwnerNotifier } from '../notifications/owner-notifier.js';
import { PlatformAuditService } from '../platform-audit/platform-audit.js';
import { VenueRolesService } from '../venue-roles/venue-roles.service.js';
import {
  applicationComplete,
  applyPatch,
  type ProfileChange,
  canReview,
  coverOf,
  DEFAULT_LAYOUT,
  MAX_APPLICATION_PHOTOS,
  photoChangeProblem,
  type Profile,
  REVIEW_STATUSES,
  reviewAction,
  validChangeRequest,
  validPatch,
  validPhotoOrder,
  venueChanges,
} from './domain/application-rules.js';
import {
  type ActivityRow,
  type AdminListFilter,
  type ApplicationRow,
  ApplicationsRepository,
  type ChangeRow,
  type Db,
  type NoteRow,
} from './applications.repository.js';

/** The longest internal note of a moderator (BACKEND_TASKS №77). */
export const MAX_NOTE_LENGTH = 2000;
/** The longest reason of a suspension (BACKEND_TASKS №78). */
export const MAX_REASON_LENGTH = 500;

const presentNote = (n: NoteRow & { authorName?: string }) => ({
  id: n.id,
  application_id: n.applicationId,
  ...(n.changeRequestId ? { change_request_id: n.changeRequestId } : {}),
  author_user_id: n.authorUserId,
  author_name: n.authorName ?? '',
  body: n.body,
  created_at: formatDbTime(n.createdAt),
  updated_at: formatDbTime(n.updatedAt),
});

const EDITABLE = ['DRAFT', 'REJECTED'];
/** Statuses whose profile changes go through change requests (BACKEND_TASKS №50: approved, not yet published, too). */
const CHANGEABLE = ['APPROVED', 'PUBLISHED'];

const profileOf = (a: ApplicationRow): Profile => ({
  name: a.name, description: a.description, address: a.address, cuisine: a.cuisine, venueType: a.venueType, phone: a.phone, email: a.email, website: a.website,
  cityId: a.cityId, lat: a.lat, lng: a.lng, priceLevel: a.priceLevel, averageCheck: a.averageCheck, hoursText: a.hoursText, photoUrls: a.photoUrls,
  openingHours: a.openingHours, eventPhone: a.eventPhone, eventTelegram: a.eventTelegram,
});

export function presentApplication(a: ApplicationRow) {
  const opt = (v: number | boolean) => (v ? v : undefined);
  return {
    id: a.id,
    owner_user_id: a.ownerUserId,
    status: a.status,
    name: a.name,
    description: a.description,
    address: a.address,
    cuisine: a.cuisine,
    venue_type: a.venueType,
    phone: a.phone,
    email: a.email,
    ...(a.website ? { website: a.website } : {}),
    city_id: a.cityId,
    lat: a.lat,
    lng: a.lng,
    price_level: a.priceLevel,
    average_check: a.averageCheck,
    photo_urls: a.photoUrls,
    // The photo shown first (BACKEND_TASKS №25): the chosen cover, else the first photo.
    cover_url: coverOf(a),
    hours_text: a.hoursText,
    ...(a.openingHours ? { opening_hours: a.openingHours } : {}),
    ...(a.eventPhone ? { event_phone: a.eventPhone } : {}),
    ...(a.eventTelegram ? { event_telegram: a.eventTelegram } : {}),
    ...(a.rejectReason ? { reject_reason: a.rejectReason } : {}),
    ...(a.venueId ? { venue_id: a.venueId } : {}),
    ...Object.fromEntries(
      Object.entries({
        booking_interval_min: opt(a.bookingIntervalMin),
        hold_minutes: opt(a.holdMinutes),
        allow_preorder: opt(a.allowPreorder),
        session_start_before_min: opt(a.sessionStartBeforeMin),
        release_before_min: opt(a.releaseBeforeMin),
        max_late_arrival_min: opt(a.maxLateArrivalMin),
        visit_duration_min: opt(a.visitDurationMin),
        max_visit_duration_min: opt(a.maxVisitDurationMin),
      }).filter(([, v]) => v !== undefined),
    ),
    created_at: formatDbTime(a.createdAt),
    updated_at: formatDbTime(a.updatedAt),
    ...(a.submittedAt ? { submitted_at: formatDbTime(a.submittedAt) } : {}),
    ...(a.reviewedAt ? { reviewed_at: formatDbTime(a.reviewedAt) } : {}),
    ...(a.publishedAt ? { published_at: formatDbTime(a.publishedAt) } : {}),
  };
}

const presentActivity = (e: ActivityRow & { actorName?: string }) => ({
  id: e.id,
  application_id: e.applicationId,
  actor_user_id: e.actorUserId,
  actor_role: e.actorRole,
  actor_name: e.actorName ?? '',
  action: e.action,
  changed_fields: e.changedFields,
  changes: e.changes,
  ...(e.changeRequestId ? { change_request_id: e.changeRequestId } : {}),
  ...(e.note ? { note: e.note } : {}),
  created_at: formatDbTime(e.createdAt),
});

/**
 * A change request; `changes` ("was → became") and the venue name help the moderator decide
 * without opening the application. Decided requests keep the journal snapshot (№34).
 */
const presentChange = (
  c: ChangeRow,
  extra: {
    changes?: ProfileChange[];
    applicationName?: LocalizedString;
    ownerName?: string;
    reviewedByName?: string;
  } = {},
) => ({
  id: c.id,
  application_id: c.applicationId,
  owner_user_id: c.ownerUserId,
  status: c.status,
  patch: c.patch,
  created_at: formatDbTime(c.createdAt),
  ...(c.note ? { note: c.note } : {}),
  ...(c.reviewedAt ? { reviewed_at: formatDbTime(c.reviewedAt), reviewed_by: c.reviewedBy } : {}),
  ...(extra.applicationName ? { application_name: extra.applicationName } : {}),
  ...(extra.ownerName ? { owner_name: extra.ownerName } : {}),
  ...(extra.reviewedByName ? { reviewed_by_name: extra.reviewedByName } : {}),
  ...(extra.changes ? { changes: extra.changes } : {}),
});

/** What only the admin console sees of an application: who works it, notes, suspension (№77, №78). */
const adminExtras = (
  a: ApplicationRow,
  extra: { assigneeName?: string; notes?: number; venue?: { suspendedAt: string | null; suspendReason: string } } = {},
) => ({
  assignee_user_id: a.assigneeUserId ?? null,
  ...(extra.assigneeName ? { assignee_name: extra.assigneeName } : {}),
  notes_count: extra.notes ?? 0,
  ...(extra.venue?.suspendedAt ? { suspended_at: formatDbTime(extra.venue.suspendedAt), suspend_reason: extra.venue.suspendReason } : {}),
});

/** Where photos uploaded for change requests of an application are stored. */
const changePhotoPrefix = (appId: string) => `venues/${appId}/changes/`;

/** Restaurant onboarding: owners fill and submit, admins review and publish; later edits go through change requests. */
@Injectable()
export class ApplicationsService {
  constructor(
    private readonly repo: ApplicationsRepository,
    private readonly catalog: CatalogService,
    private readonly media: MediaStorage,
    private readonly roles: VenueRolesService,
    private readonly clock: Clock,
    private readonly owners: OwnerNotifier,
    private readonly audit: PlatformAuditService,
    private readonly accounts: AccountsService,
  ) {}

  /**
   * Tells the owner how moderation went (BACKEND_TASKS №76): in-app (stored in this transaction) and
   * by email. Only on a real change of status, so a repeated call does not notify twice; the caller
   * runs the returned function after commit.
   */
  private notifyOwner(tx: Db, kind: ModerationEvent, app: ApplicationRow, note = '') {
    return this.owners.notify(tx, kind, { ownerId: app.ownerUserId, applicationId: app.id, venueId: app.venueId, name: app.name, note });
  }

  private now() {
    return this.clock.now().toISOString();
  }

  /** One entry of the application journal; `changes` are "was → became", `changeRequestId` ties PROFILE_CHANGE_* to its request (№34). */
  private async record(
    db: Db,
    appId: string,
    actorId: string,
    action: string,
    opts: { changed?: string[]; changes?: ProfileChange[]; changeRequestId?: string; note?: string } = {},
  ) {
    const role = (await this.repo.userRole(actorId, db)) ?? 'system';
    await this.repo.record(db, {
      id: randomUUID(),
      applicationId: appId,
      actorUserId: actorId,
      actorRole: role,
      action,
      changedFields: opts.changed ?? [],
      changes: opts.changes ?? [],
      changeRequestId: opts.changeRequestId ?? '',
      note: opts.note ?? '',
      createdAt: this.now(),
    });
  }

  async create(ownerId: string) {
    const role = await this.repo.userRole(ownerId);
    if (!role) throw notFound('user_not_found');
    if (role !== 'restaurant' && role !== 'admin') throw forbidden();
    const app = await this.repo.transaction(async (tx) => {
      const now = this.now();
      const created = await this.repo.insert(tx, {
        id: randomUUID(),
        ownerUserId: ownerId,
        status: 'DRAFT',
        name: { ru: '', en: '', ro: '' },
        description: { ru: '', en: '', ro: '' },
        address: { ru: '', en: '', ro: '' },
        cityId: 'city-balti',
        createdAt: now,
        updatedAt: now,
      });
      await this.record(tx, created.id, ownerId, 'APPLICATION_CREATED');
      return created;
    });
    return presentApplication(app);
  }

  async mine(ownerId: string) {
    return (await this.repo.byOwner(ownerId)).map(presentApplication);
  }

  /** The owner's application, or any for an admin. */
  async get(userId: string, id: string) {
    const app = await this.repo.byId(id);
    if (!app) throw notFound('not_found');
    if (app.ownerUserId !== userId && (await this.repo.userRole(userId)) !== 'admin') throw forbidden();
    return presentApplication(app);
  }

  /**
   * Deletes the application and its venue; once that is committed, their files leave storage too
   * (BACKEND_TASKS №51): everything under venues/<application>/ and venues/<venue>/, and our own
   * photos of their dishes stored elsewhere.
   */
  async remove(userId: string, id: string) {
    const gone = await this.repo.transaction(async (tx) => {
      const app = await this.repo.lock(tx, id);
      if (!app) throw notFound('not_found');
      if (app.ownerUserId !== userId && (await this.repo.userRole(userId, tx)) !== 'admin') throw forbidden();
      const venueIds = [app.id, ...(app.venueId ? [app.venueId] : [])];
      const dishes = await this.repo.menuImages(tx, venueIds);
      const files = [...app.photoUrls, app.coverUrl, ...dishes.urls].filter(Boolean);
      await this.repo.remove(tx, app);
      return { venueIds, files, keys: dishes.keys };
    });
    for (const venueId of gone.venueIds) {
      await this.media.deletePrefix(`venues/${venueId}/`);
      await this.media.deletePrefix(`menu/${venueId}/`);
    }
    await this.deleteFiles(gone.files);
    for (const key of gone.keys) await this.media.delete(key);
    return { ok: true };
  }

  /**
   * One-off clean-up of storage (BACKEND_TASKS №51): files under venues/<id>/ whose application or venue
   * is gone, and uploads nothing uses any more (a change-request photo never sent, a replaced dish photo)
   * older than a day. `dryRun` only lists them.
   */
  /**
   * Files under venues/<id>/ (venue and application photos) and menu/<venue id>/ (dish photos) whose
   * owner is gone, and files nothing references that are older than `minAgeHours` (an upload is saved
   * a moment after the file is stored, so a younger one may still be on its way).
   */
  async cleanupOrphanMedia(dryRun: boolean, minAgeHours = 24) {
    const { ids, urls, keys } = await this.repo.mediaInUse();
    const used = new Set([...keys, ...[...urls].map((url) => this.media.keyOf(url)).filter((k): k is string => Boolean(k))]);
    const cutoff = this.clock.now().getTime() - minAgeHours * 3600_000;
    const files = [...(await this.media.list('venues/')), ...(await this.media.list('menu/'))];
    const orphans = files.filter((f) => {
      const owner = f.key.split('/')[1] ?? '';
      if (!ids.has(owner)) return true;
      return !used.has(f.key) && f.lastModified.getTime() < cutoff;
    });
    if (!dryRun) for (const f of orphans) await this.media.delete(f.key);
    return { dry_run: dryRun, deleted: dryRun ? 0 : orphans.length, files: orphans.map((f) => ({ key: f.key, size: f.size })), bytes: orphans.reduce((n, f) => n + f.size, 0) };
  }

  async activity(userId: string, id: string) {
    const app = await this.repo.byId(id);
    if (!app) throw notFound('not_found');
    if (app.ownerUserId !== userId && (await this.repo.userRole(userId)) !== 'admin') throw forbidden();
    return (await this.repo.activity(id)).map(presentActivity);
  }

  /** Owner edits a draft (or a rejected application, which returns to draft). */
  async update(ownerId: string, id: string, patch: ApplicationPatch) {
    const cities = await this.catalog.listCities();
    const app = await this.repo.transaction(async (tx) => {
      const cur = await this.repo.lock(tx, id);
      if (!cur) throw notFound('not_found');
      if (cur.ownerUserId !== ownerId) throw forbidden();
      if (!EDITABLE.includes(cur.status)) throw conflict('not_editable');
      if (!validPatch(patch, cur, (c) => cities.some((x) => x.id === c && x.country === 'MD'))) throw badRequest('invalid_fields');
      const { next, changed, changes } = applyPatch(profileOf(cur), patch);
      if (!changed.length) return cur;
      const updated = await this.repo.update(tx, id, {
        ...next,
        ...(cur.status === 'REJECTED' ? { status: 'DRAFT', rejectReason: '' } : {}),
        updatedAt: this.now(),
      });
      await this.record(tx, id, ownerId, 'PROFILE_UPDATED', { changed, changes });
      // A type chosen for a venue without roles seeds the type's preset roles.
      if (changed.includes('venue_type') && next.venueType) await this.roles.seedIfEmpty(cur.venueId || cur.id, tx);
      return updated;
    });
    return presentApplication(app);
  }

  /** A venue photo: re-encoded JPEG (EXIF dropped), up to 8 per application. */
  async addPhoto(ownerId: string, id: string, data: Uint8Array) {
    const app = await this.repo.byId(id);
    if (!app) throw notFound('not_found');
    if (app.ownerUserId !== ownerId) throw forbidden();
    if (!EDITABLE.includes(app.status)) throw conflict('not_editable');
    if (app.photoUrls.length >= MAX_APPLICATION_PHOTOS) throw badRequest('max_photos');
    const key = `venues/${id}/${randomUUID()}.jpg`;
    const url = await this.media.put(key, 'image/jpeg', await photoJpeg(data));
    try {
      const updated = await this.repo.transaction(async (tx) => {
        const cur = (await this.repo.lock(tx, id))!;
        if (cur.photoUrls.length >= MAX_APPLICATION_PHOTOS) throw badRequest('max_photos');
        const row = await this.repo.update(tx, id, {
          photoUrls: [...cur.photoUrls, url],
          ...(cur.status === 'REJECTED' ? { status: 'DRAFT', rejectReason: '' } : {}),
          updatedAt: this.now(),
        });
        await this.record(tx, id, ownerId, 'PHOTO_ADDED', { changed: ['photos'], changes: [{ field: 'photos', before: null, after: url }] });
        return row;
      });
      return { application: presentApplication(updated), url };
    } catch (error) {
      await this.media.delete(key);
      throw error;
    }
  }

  async removePhoto(ownerId: string, id: string, url: string) {
    const updated = await this.repo.transaction(async (tx) => {
      const cur = await this.repo.lock(tx, id);
      if (!cur) throw notFound('not_found');
      if (cur.ownerUserId !== ownerId) throw forbidden();
      if (!EDITABLE.includes(cur.status)) throw conflict('not_editable');
      const idx = cur.photoUrls.indexOf(url);
      if (idx < 0) throw notFound('not_found');
      const row = await this.repo.update(tx, id, {
        photoUrls: cur.photoUrls.filter((_, i) => i !== idx),
        ...(cur.coverUrl === url ? { coverUrl: '' } : {}),
        ...(cur.status === 'REJECTED' ? { status: 'DRAFT', rejectReason: '' } : {}),
        updatedAt: this.now(),
      });
      await this.record(tx, id, ownerId, 'PHOTO_REMOVED', { changed: ['photos'], changes: [{ field: 'photos', before: url, after: null }] });
      return row;
    });
    const key = this.media.keyOf(url);
    if (key) await this.media.delete(key);
    return presentApplication(updated);
  }

  /**
   * A new order of the venue's photos (BACKEND_TASKS №25): every current photo exactly once. The photos
   * themselves were checked already, so the order applies at once in any status, to the live venue too.
   */
  async reorderPhotos(ownerId: string, id: string, order: string[]) {
    return this.arrangePhotos(ownerId, id, (cur) => {
      if (!validPhotoOrder(cur.photoUrls, order)) throw badRequest('invalid_photos');
      return { photoUrls: order, coverUrl: cur.coverUrl };
    });
  }

  /** The photo shown first on the venue page, the catalog and the map (BACKEND_TASKS №25); one of the venue's photos. */
  async setCover(ownerId: string, id: string, url: string) {
    return this.arrangePhotos(ownerId, id, (cur) => {
      if (!cur.photoUrls.includes(url)) throw badRequest('invalid_photos');
      return { photoUrls: cur.photoUrls, coverUrl: url };
    });
  }

  private async arrangePhotos(ownerId: string, id: string, arrange: (cur: ApplicationRow) => { photoUrls: string[]; coverUrl: string }) {
    const updated = await this.repo.transaction(async (tx) => {
      const cur = await this.repo.lock(tx, id);
      if (!cur) throw notFound('not_found');
      if (cur.ownerUserId !== ownerId && (await this.repo.userRole(ownerId, tx)) !== 'admin') throw forbidden();
      const next = arrange(cur);
      const orderChanged = next.photoUrls.some((url, i) => url !== cur.photoUrls[i]);
      const coverBefore = coverOf(cur);
      const coverAfter = coverOf(next);
      if (!orderChanged && coverBefore === coverAfter && next.coverUrl === cur.coverUrl) return cur;
      const row = await this.repo.update(tx, id, { photoUrls: next.photoUrls, coverUrl: next.coverUrl, updatedAt: this.now() });
      if (cur.venueId) await this.repo.updateVenue(tx, cur.venueId, { photoUrls: next.photoUrls, imageUrl: coverAfter });
      const changes: ProfileChange[] = [];
      if (orderChanged) changes.push({ field: 'photo_order', before: cur.photoUrls, after: next.photoUrls });
      if (coverBefore !== coverAfter) changes.push({ field: 'cover', before: coverBefore, after: coverAfter });
      if (changes.length) await this.record(tx, id, ownerId, coverBefore !== coverAfter && !orderChanged ? 'COVER_CHANGED' : 'PHOTOS_REORDERED', { changed: changes.map((c) => c.field), changes });
      return row;
    });
    return presentApplication(updated);
  }

  async submit(ownerId: string, id: string) {
    const app = await this.repo.transaction(async (tx) => {
      const cur = await this.repo.lock(tx, id);
      if (!cur) throw notFound('not_found');
      if (cur.ownerUserId !== ownerId) throw forbidden();
      if (!EDITABLE.includes(cur.status)) throw conflict('invalid_status');
      if (!applicationComplete(profileOf(cur))) throw badRequest('incomplete');
      // The owner's address must be confirmed before moderators see the venue (BACKEND_TASKS №16).
      await this.accounts.assertEmailVerified(ownerId);
      const now = this.now();
      const row = await this.repo.update(tx, id, { status: 'SUBMITTED', rejectReason: '', submittedAt: now, updatedAt: now });
      await this.record(tx, id, ownerId, 'APPLICATION_SUBMITTED');
      return row;
    });
    return presentApplication(app);
  }

  async all(status?: string) {
    return (await this.repo.all(status || undefined)).map(presentApplication);
  }

  /**
   * A moderator's decision. REJECTED is allowed from APPROVED too, until publication (BACKEND_TASKS №78).
   * Taking an application in work assigns it to the moderator when nobody works it (№77). The owner
   * is notified of APPROVED and REJECTED when the status changes (№76).
   */
  async review(adminId: string, id: string, status: string, rejectReason = '') {
    if (!(REVIEW_STATUSES as readonly string[]).includes(status)) throw badRequest('invalid_status');
    rejectReason = rejectReason.trim();
    if (status === 'REJECTED' && !rejectReason) throw badRequest('reject_reason_required');
    if (rejectReason.length > MAX_REASON_LENGTH) throw badRequest('reason_too_long');
    let publish: () => Promise<void> = async () => {};
    const app = await this.repo.transaction(async (tx) => {
      const cur = await this.repo.lock(tx, id);
      if (!cur) throw notFound('not_found');
      if (!canReview(cur.status) || cur.venueId) throw conflict('invalid_status');
      const now = this.now();
      const decided = status === 'APPROVED' || status === 'REJECTED';
      const row = await this.repo.update(tx, id, {
        status,
        rejectReason: status === 'REJECTED' ? rejectReason : '',
        ...(decided ? { reviewedAt: now } : {}),
        ...(status === 'UNDER_REVIEW' && !cur.assigneeUserId ? { assigneeUserId: adminId } : {}),
        updatedAt: now,
      });
      await this.record(tx, id, adminId, reviewAction(status), { note: rejectReason });
      if (cur.status !== status && decided) {
        publish = await this.notifyOwner(tx, status === 'APPROVED' ? 'APPLICATION_APPROVED' : 'APPLICATION_REJECTED', row, rejectReason);
        await this.audit.record(
          { actorId: adminId, action: status === 'APPROVED' ? 'application.approved' : 'application.rejected', target: { type: 'application', id }, before: { status: cur.status }, after: { status }, note: rejectReason },
          tx,
        );
      }
      return row;
    });
    await publish();
    return presentApplication(app);
  }

  /** The moderation list with search, filters and pages (BACKEND_TASKS №75), with what only admins see. */
  async adminList(f: AdminListFilter) {
    const { rows, total } = await this.repo.adminList(f);
    const [names, notes, venues] = await Promise.all([
      this.repo.userNames(rows.map((a) => a.assigneeUserId ?? '')),
      this.repo.noteCounts(rows.map((a) => a.id)),
      this.repo.venueStates(rows.map((a) => a.venueId ?? '').filter(Boolean)),
    ]);
    return {
      rows: rows.map((a) => ({
        ...presentApplication(a),
        ...adminExtras(a, { assigneeName: names.get(a.assigneeUserId ?? ''), notes: notes.get(a.id), venue: a.venueId ? venues.get(a.venueId) : undefined }),
      })),
      total,
    };
  }

  /** An application with the admin-only fields. */
  async adminGet(id: string) {
    const a = await this.repo.byId(id);
    if (!a) throw notFound('not_found');
    const [names, notes, venues] = await Promise.all([
      this.repo.userNames([a.assigneeUserId ?? '']),
      this.repo.noteCounts([a.id]),
      this.repo.venueStates(a.venueId ? [a.venueId] : []),
    ]);
    return { ...presentApplication(a), ...adminExtras(a, { assigneeName: names.get(a.assigneeUserId ?? ''), notes: notes.get(a.id), venue: a.venueId ? venues.get(a.venueId) : undefined }) };
  }

  /** An admin who may be assigned; null clears. 400 invalid_assignee for anyone else. */
  private async checkAssignee(assigneeId: string | null, db?: Db): Promise<void> {
    if (assigneeId !== null && (await this.repo.userRole(assigneeId, db)) !== 'admin') throw badRequest('invalid_assignee');
  }

  /** Who works the application (BACKEND_TASKS №77); in the platform journal, not in the owner's. */
  async assign(adminId: string, id: string, assigneeId: string | null) {
    await this.repo.transaction(async (tx) => {
      const cur = await this.repo.lock(tx, id);
      if (!cur) throw notFound('not_found');
      await this.checkAssignee(assigneeId, tx);
      if ((cur.assigneeUserId ?? null) === assigneeId) return;
      await this.repo.update(tx, id, { assigneeUserId: assigneeId });
      await this.audit.record({ actorId: adminId, action: 'application.assigned', target: { type: 'application', id }, before: { assignee_user_id: cur.assigneeUserId ?? null }, after: { assignee_user_id: assigneeId } }, tx);
    });
    return this.adminGet(id);
  }

  /** Who works a change request (BACKEND_TASKS №77). */
  async assignChange(adminId: string, changeId: string, assigneeId: string | null) {
    const change = await this.repo.transaction(async (tx) => {
      const c = await this.repo.lockChange(tx, changeId);
      if (!c) throw notFound('not_found');
      await this.checkAssignee(assigneeId, tx);
      if ((c.assigneeUserId ?? null) === assigneeId) return c;
      // In the platform journal only: the owner's journal does not show who moderates (№77).
      await this.audit.record({ actorId: adminId, action: 'change_request.assigned', target: { type: 'change_request', id: c.id }, before: { assignee_user_id: c.assigneeUserId ?? null }, after: { assignee_user_id: assigneeId } }, tx);
      return this.repo.updateChange(tx, changeId, { assigneeUserId: assigneeId });
    });
    const names = await this.repo.userNames([change.assigneeUserId ?? '']);
    return { ...presentChange(change), assignee_user_id: change.assigneeUserId ?? null, ...(names.get(change.assigneeUserId ?? '') ? { assignee_name: names.get(change.assigneeUserId ?? '') } : {}) };
  }

  /** Internal notes of an application, newest first (admins only, BACKEND_TASKS №77). */
  async notes(id: string) {
    if (!(await this.repo.byId(id))) throw notFound('not_found');
    return (await this.repo.notes(id)).map(presentNote);
  }

  async addNote(adminId: string, id: string, body: string, changeRequestId = '') {
    body = body.trim();
    if (!body) throw badRequest('note_required');
    if (body.length > MAX_NOTE_LENGTH) throw badRequest('note_too_long');
    if (!(await this.repo.byId(id))) throw notFound('not_found');
    if (changeRequestId) {
      const change = await this.repo.changeById(changeRequestId);
      if (!change || change.applicationId !== id) throw badRequest('invalid_change_request');
    }
    const now = this.now();
    const row = await this.repo.transaction((tx) =>
      this.repo.insertNote(tx, { id: randomUUID(), applicationId: id, changeRequestId, authorUserId: adminId, body, createdAt: now, updatedAt: now }),
    );
    const names = await this.repo.userNames([adminId]);
    return presentNote({ ...row, authorName: names.get(adminId) });
  }

  /** Only the author edits or deletes a note. */
  private async ownNote(adminId: string, id: string, noteId: string) {
    const note = await this.repo.note(noteId);
    if (!note || note.applicationId !== id) throw notFound('not_found');
    if (note.authorUserId !== adminId) throw forbidden('not_note_author');
    return note;
  }

  async editNote(adminId: string, id: string, noteId: string, body: string) {
    body = body.trim();
    if (!body) throw badRequest('note_required');
    if (body.length > MAX_NOTE_LENGTH) throw badRequest('note_too_long');
    await this.ownNote(adminId, id, noteId);
    const row = await this.repo.transaction((tx) => this.repo.updateNote(tx, noteId, { body, updatedAt: this.now() }));
    const names = await this.repo.userNames([adminId]);
    return presentNote({ ...row, authorName: names.get(adminId) });
  }

  async deleteNote(adminId: string, id: string, noteId: string) {
    await this.ownNote(adminId, id, noteId);
    await this.repo.transaction((tx) => this.repo.deleteNote(tx, noteId));
    return { ok: true };
  }

  /**
   * An admin takes a published venue off the site (BACKEND_TASKS №78): it leaves the catalog, the map
   * and search and takes no bookings; existing bookings stay. Journaled; the owner is told the reason.
   */
  async suspend(adminId: string, id: string, reason: string) {
    reason = reason.trim();
    if (!reason) throw badRequest('reason_required');
    if (reason.length > MAX_REASON_LENGTH) throw badRequest('reason_too_long');
    let publish: () => Promise<void> = async () => {};
    await this.repo.transaction(async (tx) => {
      const cur = await this.repo.lock(tx, id);
      if (!cur) throw notFound('not_found');
      if (cur.status !== 'PUBLISHED' || !cur.venueId) throw conflict('not_published');
      const state = (await this.repo.venueStates([cur.venueId], tx)).get(cur.venueId);
      if (state?.suspendedAt) throw conflict('already_suspended');
      const now = this.now();
      await this.repo.updateVenue(tx, cur.venueId, { suspendedAt: now, suspendReason: reason });
      await this.repo.update(tx, id, { updatedAt: now });
      await this.record(tx, id, adminId, 'VENUE_SUSPENDED', { changed: ['suspended'], changes: [{ field: 'suspended', before: false, after: true }], note: reason });
      publish = await this.notifyOwner(tx, 'VENUE_SUSPENDED', cur, reason);
      await this.audit.record({ actorId: adminId, action: 'venue.suspended', target: { type: 'venue', id: cur.venueId }, before: { suspended: false }, after: { suspended: true }, note: reason }, tx);
    });
    await publish();
    return this.adminGet(id);
  }

  /** The venue is back on the site. */
  async restore(adminId: string, id: string) {
    let publish: () => Promise<void> = async () => {};
    await this.repo.transaction(async (tx) => {
      const cur = await this.repo.lock(tx, id);
      if (!cur) throw notFound('not_found');
      if (cur.status !== 'PUBLISHED' || !cur.venueId) throw conflict('not_published');
      const state = (await this.repo.venueStates([cur.venueId], tx)).get(cur.venueId);
      if (!state?.suspendedAt) throw conflict('not_suspended');
      const now = this.now();
      await this.repo.updateVenue(tx, cur.venueId, { suspendedAt: null, suspendReason: '' });
      await this.repo.update(tx, id, { updatedAt: now });
      await this.record(tx, id, adminId, 'VENUE_RESTORED', { changed: ['suspended'], changes: [{ field: 'suspended', before: true, after: false }] });
      publish = await this.notifyOwner(tx, 'VENUE_RESTORED', cur);
      await this.audit.record({ actorId: adminId, action: 'venue.restored', target: { type: 'venue', id: cur.venueId }, before: { suspended: true }, after: { suspended: false } }, tx);
    });
    await publish();
    return this.adminGet(id);
  }

  /** Approved → a live venue with a booking-ready floor plan and signed table QR codes. */
  async publish(adminId: string, id: string) {
    let publish: () => Promise<void> = async () => {};
    const app = await this.repo.transaction(async (tx) => {
      const cur = await this.repo.lock(tx, id);
      if (!cur) throw notFound('not_found');
      if (cur.status !== 'APPROVED' || cur.venueId) throw conflict('not_approvable');
      const venueId = `venue-${randomUUID()}`;
      const or = (v: number, d: number) => v || d;
      await this.repo.insertVenue(tx, {
        id: venueId,
        cityId: cur.cityId || 'city-balti',
        name: cur.name,
        description: cur.description,
        cuisine: cur.cuisine,
        venueType: cur.venueType,
        priceLevel: cur.priceLevel,
        address: cur.address,
        lat: cur.lat,
        lng: cur.lng,
        averageCheck: cur.averageCheck,
        openNow: true,
        imageUrl: coverOf(cur),
        photoUrls: cur.photoUrls,
        phone: cur.phone,
        website: cur.website,
        hoursText: cur.hoursText,
        openingHours: cur.openingHours,
        eventPhone: cur.eventPhone,
        eventTelegram: cur.eventTelegram,
        // The floor plan prepared before publication (BACKEND_TASKS №28).
        floorLayout: cur.floorLayout,
        sessionStartBeforeMin: or(cur.sessionStartBeforeMin, 60),
        releaseBeforeMin: or(cur.releaseBeforeMin, 15),
        bookingIntervalMin: or(cur.bookingIntervalMin, 30),
        holdMinutes: or(cur.holdMinutes, 15),
        // An application's 0 means "not set": the venue keeps the default.
        maxLateArrivalMin: cur.maxLateArrivalMin || null,
        visitDurationMin: or(cur.visitDurationMin, 90),
        maxVisitDurationMin: or(cur.maxVisitDurationMin, 180),
        allowPreorder: cur.allowPreorder,
        // Rules set before publication (BACKEND_TASKS №37) win over the older columns.
        ...cur.bookingRules,
      });
      // The owner's draft plan keeps its table ids and QR tokens (codes printed before the launch work);
      // without one the venue starts from the default plan.
      await this.repo.insertTables(
        tx,
        cur.floorTables.length
          ? cur.floorTables.map((t) => ({ id: t.id, venueId, number: t.number, seats: t.seats, status: 'FREE', x: t.x, y: t.y, zone: t.zone, qrToken: t.qrToken }))
          : DEFAULT_LAYOUT.map((p, i) => ({ id: randomUUID(), venueId, number: i + 1, seats: p.seats, status: 'FREE', x: p.x, y: p.y, zone: p.zone, qrToken: randomQr() })),
      );
      await this.repo.moveToVenue(tx, id, venueId);
      const now = this.now();
      const row = await this.repo.update(tx, id, { status: 'PUBLISHED', venueId, publishedAt: now, updatedAt: now });
      await this.record(tx, id, adminId, 'APPLICATION_PUBLISHED');
      publish = await this.notifyOwner(tx, 'APPLICATION_PUBLISHED', row);
      await this.audit.record({ actorId: adminId, action: 'application.published', target: { type: 'application', id }, before: { status: cur.status }, after: { status: 'PUBLISHED', venue_id: venueId } }, tx);
      return row;
    });
    await publish();
    return { application: presentApplication(app), venue_id: app.venueId };
  }

  /** The owner takes a submitted application back to draft before a moderator starts on it (BACKEND_TASKS №50). */
  async withdraw(ownerId: string, id: string) {
    const app = await this.repo.transaction(async (tx) => {
      const cur = await this.repo.lock(tx, id);
      if (!cur) throw notFound('not_found');
      if (cur.ownerUserId !== ownerId) throw forbidden();
      if (cur.status !== 'SUBMITTED') throw conflict('not_withdrawable');
      const row = await this.repo.update(tx, id, { status: 'DRAFT', updatedAt: this.now() });
      await this.record(tx, id, ownerId, 'APPLICATION_WITHDRAWN');
      return row;
    });
    return presentApplication(app);
  }

  /** A photo for a change request of an approved or published venue (BACKEND_TASKS №49); added only on approval. */
  async uploadChangePhoto(ownerId: string, id: string, data: Uint8Array) {
    const app = await this.repo.byId(id);
    if (!app) throw notFound('not_found');
    if (app.ownerUserId !== ownerId) throw forbidden();
    if (!CHANGEABLE.includes(app.status)) throw conflict('conflict');
    const url = await this.media.put(`${changePhotoPrefix(id)}${randomUUID()}.jpg`, 'image/jpeg', await photoJpeg(data));
    return { url };
  }

  /** After approval (and once published) the owner asks for profile changes; an admin applies them. */
  async requestChange(ownerId: string, id: string, patch: ApplicationPatch) {
    const app = await this.repo.byId(id);
    if (!app) throw notFound('not_found');
    if (app.ownerUserId !== ownerId) throw forbidden();
    if (!CHANGEABLE.includes(app.status)) throw conflict('conflict');
    const cities = await this.catalog.listCities();
    if (!validChangeRequest(patch, app, (c) => cities.some((x) => x.id === c && x.country === 'MD'))) throw badRequest('invalid_fields');
    const photoProblem = photoChangeProblem(patch, app.photoUrls, (url) => this.media.keyOf(url)?.startsWith(changePhotoPrefix(id)) ?? false);
    if (photoProblem) throw badRequest(photoProblem);
    const change = await this.repo.transaction(async (tx) => {
      const row = await this.repo.insertChange(tx, { id: randomUUID(), applicationId: id, ownerUserId: ownerId, status: 'PENDING', patch, createdAt: this.now() });
      // What the owner asks for, against the profile as it is now.
      const { changed, changes } = applyPatch(profileOf(app), patch);
      await this.record(tx, id, ownerId, 'PROFILE_CHANGE_REQUESTED', { changed, changes, changeRequestId: row.id });
      return row;
    });
    return presentChange(change);
  }

  /** The owner withdraws a pending request; photos uploaded only for it are deleted (BACKEND_TASKS №19). */
  async withdrawChange(ownerId: string, id: string, changeId: string) {
    let dropped: string[] = [];
    const change = await this.repo.transaction(async (tx) => {
      const c = await this.repo.lockChange(tx, changeId);
      if (!c || c.applicationId !== id) throw notFound('not_found');
      // The venue's owner now (after a hand-over, a request of the previous owner too).
      if ((await this.repo.byId(id, tx))?.ownerUserId !== ownerId) throw forbidden();
      if (c.status !== 'PENDING') throw conflict('not_pending');
      const row = await this.repo.updateChange(tx, changeId, { status: 'WITHDRAWN', reviewedAt: this.now(), reviewedBy: ownerId });
      await this.record(tx, id, ownerId, 'PROFILE_CHANGE_WITHDRAWN', { changeRequestId: changeId });
      dropped = await this.unusedUploads(tx, c, c.patch.add_photos ?? []);
      return row;
    });
    await this.deleteFiles(dropped);
    return presentChange(change);
  }

  /** Uploads of a request no longer needed: not on the venue and not wanted by another pending request. */
  private async unusedUploads(db: Db, c: ChangeRow, urls: string[]): Promise<string[]> {
    if (!urls.length) return [];
    const app = await this.repo.byId(c.applicationId, db);
    const keep = new Set([...(app?.photoUrls ?? []), ...(await this.repo.pendingPhotoUploads(db, c.applicationId, c.id))]);
    return urls.filter((url) => !keep.has(url));
  }

  private async deleteFiles(urls: string[]) {
    for (const url of urls) {
      const key = this.media.keyOf(url);
      if (key) await this.media.delete(key);
    }
  }

  async changes(ownerId?: string) {
    return this.presentChanges(await this.repo.changes(ownerId), false);
  }

  /** The moderation list of change requests: search, statuses, assignee, pages (BACKEND_TASKS №75, №77). */
  async adminChanges(f: AdminListFilter) {
    const { rows, total } = await this.repo.adminChanges(f);
    return { rows: await this.presentChanges(rows, true), total };
  }

  private async presentChanges(rows: ChangeRow[], admin: boolean) {
    const apps = new Map((await this.repo.byIds([...new Set(rows.map((c) => c.applicationId))])).map((a) => [a.id, a]));
    const decidedIds = rows.filter((c) => c.status !== 'PENDING').map((c) => c.id);
    const journalDiffs = await this.repo.changeRequestDiffs(decidedIds);
    const names = await this.repo.userNames([
      ...rows.map((c) => c.ownerUserId),
      ...rows.map((c) => c.reviewedBy).filter(Boolean),
      ...(admin ? rows.map((c) => c.assigneeUserId ?? '') : []),
    ]);
    return rows.map((c) => {
      const app = apps.get(c.applicationId);
      const live = app && c.status === 'PENDING' ? applyPatch(profileOf(app), c.patch).changes : undefined;
      const changes = live?.length ? live : journalDiffs.get(c.id);
      const json = presentChange(c, {
        applicationName: app?.name,
        ownerName: names.get(c.ownerUserId),
        reviewedByName: c.reviewedBy ? names.get(c.reviewedBy) : undefined,
        ...(changes?.length ? { changes } : {}),
      });
      if (!admin) return json;
      const assigneeName = c.assigneeUserId ? names.get(c.assigneeUserId) : undefined;
      return { ...json, assignee_user_id: c.assigneeUserId ?? null, ...(assigneeName ? { assignee_name: assigneeName } : {}) };
    });
  }

  async reviewChange(adminId: string, changeId: string, status: string, note = '') {
    let dropped: string[] = [];
    let publish: () => Promise<void> = async () => {};
    const change = await this.repo.transaction(async (tx) => {
      const c = await this.repo.lockChange(tx, changeId);
      if (!c) throw notFound('not_found');
      if (c.status !== 'PENDING') throw conflict('conflict');
      const reviewed = { reviewedAt: this.now(), reviewedBy: adminId, note: note.trim() };
      if (status === 'APPROVED') {
        const app = await this.repo.lock(tx, c.applicationId);
        if (!app) throw notFound('not_found');
        const { next, changed, changes } = applyPatch(profileOf(app), c.patch);
        // The venue's photos may have changed since the request: it still has to keep 1–8.
        if (changed.includes('photos') && next.photoUrls.length > MAX_APPLICATION_PHOTOS) throw conflict('max_photos');
        if (changed.includes('photos') && !next.photoUrls.length) throw conflict('photo_required');
        await this.repo.update(tx, app.id, { ...next, updatedAt: this.now() });
        // The live venue gets only the requested fields; the rest of its profile is left as it is.
        const venuePatch = {
          ...venueChanges(next, changed),
          ...(changed.includes('photos') ? { photoUrls: next.photoUrls, imageUrl: coverOf({ coverUrl: app.coverUrl, photoUrls: next.photoUrls }) } : {}),
        };
        if (app.venueId && Object.keys(venuePatch).length) await this.repo.updateVenue(tx, app.venueId, venuePatch);
        await this.record(tx, app.id, adminId, 'PROFILE_CHANGE_APPROVED', { changed, changes, changeRequestId: c.id, note: reviewed.note });
        // Photos taken down leave storage once the venue no longer shows them.
        dropped = (c.patch.remove_photos ?? []).filter((url) => !next.photoUrls.includes(url));
        publish = await this.notifyOwner(tx, 'CHANGE_REQUEST_APPROVED', app, reviewed.note);
        await this.audit.record({ actorId: adminId, action: 'change_request.approved', target: { type: 'change_request', id: c.id }, after: { fields: changed }, note: reviewed.note }, tx);
        return this.repo.updateChange(tx, changeId, { status: 'APPROVED', ...reviewed });
      }
      if (status === 'REJECTED') {
        const app = await this.repo.byId(c.applicationId, tx);
        const { changed, changes } = app ? applyPatch(profileOf(app), c.patch) : { changed: [] as string[], changes: [] as ProfileChange[] };
        await this.record(tx, c.applicationId, adminId, 'PROFILE_CHANGE_REJECTED', {
          changed,
          changes,
          changeRequestId: c.id,
          note: reviewed.note,
        });
        dropped = await this.unusedUploads(tx, c, c.patch.add_photos ?? []);
        if (app) publish = await this.notifyOwner(tx, 'CHANGE_REQUEST_REJECTED', app, reviewed.note);
        await this.audit.record({ actorId: adminId, action: 'change_request.rejected', target: { type: 'change_request', id: c.id }, note: reviewed.note }, tx);
        return this.repo.updateChange(tx, changeId, { status: 'REJECTED', ...reviewed });
      }
      throw badRequest('bad_request');
    });
    await publish();
    await this.deleteFiles(dropped);
    return presentChange(change);
  }
}
