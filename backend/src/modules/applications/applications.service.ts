import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors/domain-error.js';
import { randomQr } from '../../core/qr/qr-token.js';
import { Clock, formatDbTime } from '../../core/time/time.js';
import type { LocalizedString } from '../../database/schema/columns.js';
import type { ApplicationPatch } from '../../database/schema/restaurant.js';
import { photoJpeg } from '../../integrations/storage/image.js';
import { MediaStorage } from '../../integrations/storage/media-storage.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { VenueRolesService } from '../venue-roles/venue-roles.service.js';
import {
  applicationComplete,
  applyPatch,
  type ProfileChange,
  canReview,
  DEFAULT_LAYOUT,
  MAX_APPLICATION_PHOTOS,
  photoChangeProblem,
  type Profile,
  REVIEW_STATUSES,
  reviewAction,
  validChangeRequest,
  validPatch,
  venueChanges,
} from './domain/application-rules.js';
import { type ActivityRow, type ApplicationRow, ApplicationsRepository, type ChangeRow, type Db } from './applications.repository.js';

const EDITABLE = ['DRAFT', 'REJECTED'];
/** Statuses whose profile changes go through change requests (BACKEND_TASKS №50: approved, not yet published, too). */
const CHANGEABLE = ['APPROVED', 'PUBLISHED'];

const profileOf = (a: ApplicationRow): Profile => ({
  name: a.name, description: a.description, address: a.address, cuisine: a.cuisine, venueType: a.venueType, phone: a.phone, email: a.email, website: a.website,
  cityId: a.cityId, lat: a.lat, lng: a.lng, priceLevel: a.priceLevel, averageCheck: a.averageCheck, hoursText: a.hoursText, photoUrls: a.photoUrls,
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
    hours_text: a.hoursText,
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
  ) {}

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

  async remove(userId: string, id: string) {
    await this.repo.transaction(async (tx) => {
      const app = await this.repo.lock(tx, id);
      if (!app) throw notFound('not_found');
      if (app.ownerUserId !== userId && (await this.repo.userRole(userId, tx)) !== 'admin') throw forbidden();
      await this.repo.remove(tx, app);
    });
    return { ok: true };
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

  async submit(ownerId: string, id: string) {
    const app = await this.repo.transaction(async (tx) => {
      const cur = await this.repo.lock(tx, id);
      if (!cur) throw notFound('not_found');
      if (cur.ownerUserId !== ownerId) throw forbidden();
      if (!EDITABLE.includes(cur.status)) throw conflict('invalid_status');
      if (!applicationComplete(profileOf(cur))) throw badRequest('incomplete');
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

  async review(adminId: string, id: string, status: string, rejectReason = '') {
    if (!(REVIEW_STATUSES as readonly string[]).includes(status)) throw badRequest('invalid_status');
    if (status === 'REJECTED' && !rejectReason.trim()) throw badRequest('reject_reason_required');
    const app = await this.repo.transaction(async (tx) => {
      const cur = await this.repo.lock(tx, id);
      if (!cur) throw notFound('not_found');
      if (!canReview(cur.status) || cur.venueId) throw conflict('invalid_status');
      const now = this.now();
      const decided = status === 'APPROVED' || status === 'REJECTED';
      const row = await this.repo.update(tx, id, { status, rejectReason: status === 'REJECTED' ? rejectReason : '', ...(decided ? { reviewedAt: now } : {}), updatedAt: now });
      await this.record(tx, id, adminId, reviewAction(status), { note: rejectReason });
      return row;
    });
    return presentApplication(app);
  }

  /** Approved → a live venue with a booking-ready floor plan and signed table QR codes. */
  async publish(adminId: string, id: string) {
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
        imageUrl: cur.photoUrls[0] ?? '',
        photoUrls: cur.photoUrls,
        phone: cur.phone,
        website: cur.website,
        hoursText: cur.hoursText,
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
      await this.repo.insertTables(
        tx,
        DEFAULT_LAYOUT.map((p, i) => {
          const tableId = randomUUID();
          return { id: tableId, venueId, number: i + 1, seats: p.seats, status: 'FREE', x: p.x, y: p.y, zone: p.zone, qrToken: randomQr() };
        }),
      );
      await this.repo.moveToVenue(tx, id, venueId);
      const now = this.now();
      const row = await this.repo.update(tx, id, { status: 'PUBLISHED', venueId, publishedAt: now, updatedAt: now });
      await this.record(tx, id, adminId, 'APPLICATION_PUBLISHED');
      return row;
    });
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
    const rows = await this.repo.changes(ownerId);
    const apps = new Map((await this.repo.byIds([...new Set(rows.map((c) => c.applicationId))])).map((a) => [a.id, a]));
    const decidedIds = rows.filter((c) => c.status !== 'PENDING').map((c) => c.id);
    const journalDiffs = await this.repo.changeRequestDiffs(decidedIds);
    const names = await this.repo.userNames([
      ...rows.map((c) => c.ownerUserId),
      ...rows.map((c) => c.reviewedBy).filter(Boolean),
    ]);
    return rows.map((c) => {
      const app = apps.get(c.applicationId);
      const live = app && c.status === 'PENDING' ? applyPatch(profileOf(app), c.patch).changes : undefined;
      const changes = live?.length ? live : journalDiffs.get(c.id);
      return presentChange(c, {
        applicationName: app?.name,
        ownerName: names.get(c.ownerUserId),
        reviewedByName: c.reviewedBy ? names.get(c.reviewedBy) : undefined,
        ...(changes?.length ? { changes } : {}),
      });
    });
  }

  async reviewChange(adminId: string, changeId: string, status: string, note = '') {
    let dropped: string[] = [];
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
          ...(changed.includes('photos') ? { photoUrls: next.photoUrls, imageUrl: next.photoUrls[0] ?? '' } : {}),
        };
        if (app.venueId && Object.keys(venuePatch).length) await this.repo.updateVenue(tx, app.venueId, venuePatch);
        await this.record(tx, app.id, adminId, 'PROFILE_CHANGE_APPROVED', { changed, changes, changeRequestId: c.id, note: reviewed.note });
        // Photos taken down leave storage once the venue no longer shows them.
        dropped = (c.patch.remove_photos ?? []).filter((url) => !next.photoUrls.includes(url));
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
        return this.repo.updateChange(tx, changeId, { status: 'REJECTED', ...reviewed });
      }
      throw badRequest('bad_request');
    });
    await this.deleteFiles(dropped);
    return presentChange(change);
  }
}
