import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { badRequest, conflict, notFound } from '../../core/errors/domain-error.js';
import { Clock, formatDbTime } from '../../core/time/time.js';
import type { LocalizedString } from '../../database/schema/columns.js';
import { coverJpeg } from '../../integrations/storage/image.js';
import { MediaStorage } from '../../integrations/storage/media-storage.js';
import { presentMenuItem } from '../catalog/catalog.presenter.js';
import { type ActivityInput, changesOf, VenueActivityService } from '../venue-activity/venue-activity.js';
import { VenueAccessService } from '../venue-access/venue-access.service.js';
import {
  applyOrder,
  categoryError,
  categoryKey,
  dishError,
  EMPTY_TEXT,
  isBlank,
  mergeText,
  missingTranslations,
  orderMenu,
  type OrderRequest,
  placeAtEnd,
  renumber,
  stopUntil,
  type TextPatch,
} from './domain/menu-rules.js';
import { type MenuPatch, MenuRepository, type MenuRow, type Tx } from './menu.repository.js';

/** A dish as the owner sends it: every field optional; null clears what can be cleared. */
export type DishInput = {
  category?: TextPatch;
  name?: TextPatch;
  description?: TextPatch;
  ingredients?: TextPatch | null;
  allergens?: string[] | null;
  price?: number;
  weight_g?: number | null;
  volume_ml?: number | null;
  image_url?: string | null;
  contains_alcohol?: boolean;
  requires_age_18?: boolean;
  tags?: string[] | null;
  stopped?: boolean;
};

export type BulkInput = {
  action: 'stop' | 'resume' | 'move' | 'delete';
  item_ids: string[];
  /** move: the category by its key (an existing one) or by names (an existing or a new one). */
  category?: string | TextPatch;
  /** stop: 'end_of_day', an ISO time, or null (until resumed). */
  until?: string | null;
};

type BulkResult = { id: string; ok: true; changed: boolean } | { id: string; ok: false; error: string };

/** The owner's view of a dish: translations, stop details and the version for safe edits. */
export function presentOwnerMenuItem(m: MenuRow) {
  return {
    ...presentMenuItem(m),
    missing_translations: missingTranslations(m),
    ...(m.stopped
      ? {
          stopped_until: m.stoppedUntil ? formatDbTime(m.stoppedUntil) : null,
          stopped_at: m.stoppedAt ? formatDbTime(m.stoppedAt) : null,
          stopped_by: m.stoppedBy || m.stoppedByName ? { id: m.stoppedBy, name: m.stoppedByName } : null,
        }
      : {}),
    version: m.version,
    updated_at: formatDbTime(m.updatedAt),
  };
}

const label = (m: { name: LocalizedString }) => m.name.ru || m.name.en || m.name.ro;
const snapshot = (m: MenuRow) => ({
  name: m.name.ru,
  name_en: m.name.en,
  name_ro: m.name.ro,
  category: m.category.ru,
  price: m.price,
  stopped: m.stopped,
  contains_alcohol: m.containsAlcohol,
  requires_age_18: m.requiresAge18,
  image_url: m.imageUrl,
});
const NOT_STOPPED = { stopped: false, stoppedUntil: null, stoppedAt: null, stoppedBy: '', stoppedByName: '' } as const;

/**
 * The venue menu for owners and staff (BACKEND_TASKS №24, №26, №46–48): partial edits with versions,
 * batch actions and categories in one transaction, order, stop list with automatic return, photos.
 */
@Injectable()
export class MenuService {
  private readonly logger = new Logger(MenuService.name);

  constructor(
    private readonly repo: MenuRepository,
    private readonly access: VenueAccessService,
    private readonly journal: VenueActivityService,
    private readonly media: MediaStorage,
    private readonly clock: Clock,
  ) {}

  /** The published venue id when the user may do any of `capabilities` there, else 403 / 404. */
  private async venueFor(userId: string, id: string, ...capabilities: Parameters<VenueAccessService['requireCapability']>[2][]) {
    const standing = await this.access.requireStanding(userId, id, ...capabilities);
    const venue = await this.repo.venue(standing.venueId);
    if (!venue) throw notFound('not_found');
    return { venue, canEdit: standing.permissions.has('venue.menu_edit') };
  }

  private ownMedia = (url: string) => this.media.keyOf(url) !== undefined;

  private now(): string {
    return this.clock.now().toISOString();
  }

  /** Every dish in display order; `stopped` filters the stop list. */
  async menu(userId: string, id: string, opts: { stopped?: boolean } = {}) {
    const { venue, canEdit } = await this.venueFor(userId, id, 'venue.menu_edit', 'venue.menu_stop');
    const items = orderMenu(await this.repo.menuOf(venue.id)).filter((m) => opts.stopped === undefined || m.stopped === opts.stopped);
    return { menu: items.map(presentOwnerMenuItem), can_edit: canEdit };
  }

  private async item(venueId: string, itemId: string, db?: Tx) {
    const item = await this.repo.item(itemId, db);
    if (!item || item.venueId !== venueId) throw notFound('not_found');
    return item;
  }

  /** The stored fields a dish gets from an input over its current values (or the defaults of a new dish). */
  private build(cur: MenuRow | undefined, input: DishInput, categories: Map<string, LocalizedString>) {
    let category = mergeText(cur?.category, input.category);
    // A new or changed category named like an existing one joins it: its other languages come along.
    const existing = categories.get(categoryKey(category));
    if (input.category && existing) category = { ru: category.ru || existing.ru, en: category.en || existing.en, ro: category.ro || existing.ro };
    const containsAlcohol = input.contains_alcohol ?? cur?.containsAlcohol ?? false;
    // 18+ that only came from alcohol goes when the alcohol does; a non-alcoholic 18+ dish (hookah) keeps it.
    const requiresAge18 = input.requires_age_18 ?? (cur?.containsAlcohol && !containsAlcohol ? false : (cur?.requiresAge18 ?? false));
    const fields = {
      category,
      name: mergeText(cur?.name, input.name),
      description: mergeText(cur?.description, input.description),
      ingredients: input.ingredients === null ? null : input.ingredients ? mergeText(cur?.ingredients, input.ingredients) : (cur?.ingredients ?? null),
      allergens: input.allergens === null ? [] : (input.allergens ?? cur?.allergens ?? []),
      price: input.price ?? cur?.price ?? 0,
      weightG: input.weight_g === null ? 0 : (input.weight_g ?? cur?.weightG ?? 0),
      volumeMl: input.volume_ml === null ? 0 : (input.volume_ml ?? cur?.volumeMl ?? 0),
      imageUrl: input.image_url === null ? '' : input.image_url !== undefined ? input.image_url.trim() : (cur?.imageUrl ?? ''),
      containsAlcohol,
      // Alcohol is always 18+.
      requiresAge18: containsAlcohol || requiresAge18,
      tags: input.tags === null ? [] : input.tags ? [...new Set(input.tags.map((t) => t.trim()))] : (cur?.tags ?? []),
    };
    if (fields.ingredients && isBlank(fields.ingredients)) fields.ingredients = null;
    const error = dishError(fields, this.ownMedia);
    if (error) throw badRequest(error);
    return fields;
  }

  /** Fields to save when the photo URL changes: an uploaded photo is replaced, so its wide copy and files go. */
  private photoChange(cur: MenuRow | undefined, imageUrl: string): { patch: MenuPatch; dropKeys: string[] } {
    if (!cur || cur.imageUrl === imageUrl) return { patch: {}, dropKeys: [] };
    return { patch: { imageWideUrl: '', imageKeys: [] }, dropKeys: cur.imageKeys };
  }

  private categoryNames(items: MenuRow[]): Map<string, LocalizedString> {
    const out = new Map<string, LocalizedString>();
    for (const m of orderMenu(items)) if (!out.has(categoryKey(m.category))) out.set(categoryKey(m.category), m.category);
    return out;
  }

  private stopFields(stopped: boolean, by: { id: string; name: string }, until: Date | null, at: string): MenuPatch {
    return stopped ? { stopped: true, stoppedUntil: until ? until.toISOString() : null, stoppedAt: at, stoppedBy: by.id, stoppedByName: by.name } : { ...NOT_STOPPED };
  }

  /** A new dish at the end of its category (or a full edit of `id` when it exists, as before). */
  async create(userId: string, id: string, input: DishInput & { id?: string }) {
    if (input.id?.trim()) {
      const cur = await this.repo.item(input.id.trim());
      if (cur) return this.update(userId, id, cur.id, input);
    }
    const { venue } = await this.venueFor(userId, id, 'venue.menu_edit');
    const at = this.now();
    const saved = await this.repo.transaction(async (tx) => {
      await this.repo.lockVenue(tx, venue.id);
      const all = await this.repo.menuOf(venue.id, tx);
      const fields = this.build(undefined, input, this.categoryNames(all));
      const by = input.stopped ? { id: userId, name: await this.repo.userName(userId, tx) } : { id: '', name: '' };
      const row = await this.repo.insert(tx, {
        id: input.id?.trim() || randomUUID(),
        venueId: venue.id,
        ...fields,
        position: 0,
        ...this.stopFields(!!input.stopped, by, null, at),
        updatedAt: at,
      });
      await this.repo.setPositions(tx, renumber(placeAtEnd(orderMenu(all), row)));
      await this.journal.record(tx, { venueId: venue.id, actorId: userId, action: 'MENU_ITEM_CREATED', target: { type: 'menu_item', id: row.id, label: label(row) } });
      return (await this.repo.item(row.id, tx))!;
    });
    return presentOwnerMenuItem(saved);
  }

  /**
   * Partial edit (BACKEND_TASKS №47): only the given fields and languages change. With `version`
   * (or If-Match) a stale copy gets 409 menu_item_conflict with the current dish.
   */
  async update(userId: string, id: string, itemId: string, input: DishInput, expectedVersion?: number) {
    const { venue } = await this.venueFor(userId, id, 'venue.menu_edit');
    const at = this.now();
    let dropKeys: string[] = [];
    const saved = await this.repo.transaction(async (tx) => {
      await this.repo.lockVenue(tx, venue.id);
      const cur = await this.item(venue.id, itemId, tx);
      if (expectedVersion !== undefined && cur.version !== expectedVersion) throw conflict('menu_item_conflict', { item: presentOwnerMenuItem(cur) });
      const all = await this.repo.menuOf(venue.id, tx);
      const fields = this.build(cur, input, this.categoryNames(all.filter((m) => m.id !== cur.id)));
      const photo = this.photoChange(cur, fields.imageUrl);
      dropKeys = photo.dropKeys;
      let stop: MenuPatch = {};
      if (input.stopped !== undefined && input.stopped !== cur.stopped) {
        stop = this.stopFields(input.stopped, { id: userId, name: input.stopped ? await this.repo.userName(userId, tx) : '' }, null, at);
      }
      const row = (await this.repo.update(tx, cur.id, { ...fields, ...photo.patch, ...stop }, at, cur.version))!;
      if (categoryKey(row.category) !== categoryKey(cur.category)) {
        await this.repo.setPositions(tx, renumber(placeAtEnd(orderMenu(all.map((m) => (m.id === row.id ? row : m))), row)));
      }
      const changes = changesOf(snapshot(cur), snapshot(row));
      if (changes.length) await this.journal.record(tx, { venueId: venue.id, actorId: userId, action: 'MENU_ITEM_UPDATED', target: { type: 'menu_item', id: row.id, label: label(row) }, changes });
      return (await this.repo.item(row.id, tx))!;
    });
    for (const key of dropKeys) await this.media.delete(key);
    return presentOwnerMenuItem(saved);
  }

  async remove(userId: string, id: string, itemId: string) {
    const { venue } = await this.venueFor(userId, id, 'venue.menu_edit');
    const item = await this.repo.transaction(async (tx) => {
      const cur = await this.item(venue.id, itemId, tx);
      await this.repo.delete(tx, [cur.id]);
      await this.journal.record(tx, { venueId: venue.id, actorId: userId, action: 'MENU_ITEM_DELETED', target: { type: 'menu_item', id: cur.id, label: label(cur) } });
      return cur;
    });
    for (const key of item.imageKeys) await this.media.delete(key);
    return { ok: true };
  }

  /** The journal entry of a stop-list change, or undefined when nothing changed. */
  private stopEntry(venueId: string, userId: string, before: MenuRow, after: MenuRow): ActivityInput | undefined {
    const until = (m: MenuRow) => (m.stopped && m.stoppedUntil ? formatDbTime(m.stoppedUntil) : null);
    if (before.stopped === after.stopped && until(before) === until(after)) return undefined;
    return {
      venueId,
      actorId: userId,
      action: after.stopped ? 'MENU_ITEM_STOPPED' : 'MENU_ITEM_RESUMED',
      target: { type: 'menu_item', id: after.id, label: label(after) },
      changes: changesOf({ stopped: before.stopped, stopped_until: until(before) }, { stopped: after.stopped, stopped_until: until(after) }),
    };
  }

  /**
   * Stop list (BACKEND_TASKS №48): a stopped dish disappears from the guest menu until resumed, until the
   * venue next opens ('end_of_day') or until a given time; who and when is kept and journalled.
   */
  async setStopped(userId: string, id: string, itemId: string, stopped: boolean, until?: string | null) {
    const { venue } = await this.venueFor(userId, id, 'venue.menu_stop', 'venue.menu_edit');
    const at = this.now();
    const when = stopped ? stopUntil(until, this.clock.now(), venue.hoursText) : { at: null };
    if ('error' in when) throw badRequest(when.error);
    const saved = await this.repo.transaction(async (tx) => {
      const cur = await this.item(venue.id, itemId, tx);
      const sameStop = cur.stopped === stopped && (!stopped || (cur.stoppedUntil ? formatDbTime(cur.stoppedUntil) : null) === (when.at ? formatDbTime(when.at.toISOString()) : null));
      if (sameStop) return cur;
      const name = stopped ? await this.repo.userName(userId, tx) : '';
      const row = (await this.repo.update(tx, cur.id, this.stopFields(stopped, { id: userId, name }, when.at, at), at))!;
      const entry = this.stopEntry(venue.id, userId, cur, row);
      if (entry) await this.journal.record(tx, entry);
      return row;
    });
    return presentOwnerMenuItem(saved);
  }

  /** One action for many dishes in one transaction, with a result per dish (BACKEND_TASKS №47). */
  async bulk(userId: string, id: string, input: BulkInput) {
    const editing = input.action === 'move' || input.action === 'delete';
    const { venue } = await this.venueFor(userId, id, ...(editing ? (['venue.menu_edit'] as const) : (['venue.menu_stop', 'venue.menu_edit'] as const)));
    const ids = [...new Set(input.item_ids)];
    const at = this.now();
    const when = input.action === 'stop' ? stopUntil(input.until, this.clock.now(), venue.hoursText) : { at: null };
    if ('error' in when) throw badRequest(when.error);
    let dropKeys: string[] = [];
    const results = await this.repo.transaction(async (tx) => {
      await this.repo.lockVenue(tx, venue.id);
      const all = await this.repo.menuOf(venue.id, tx);
      const byId = new Map(all.map((m) => [m.id, m]));
      const out: BulkResult[] = [];
      const targets: MenuRow[] = [];
      for (const itemId of ids) {
        const m = byId.get(itemId);
        if (m) targets.push(m);
        else out.push({ id: itemId, ok: false, error: 'not_found' });
      }
      if (input.action === 'delete') {
        await this.repo.delete(tx, targets.map((m) => m.id));
        for (const m of targets) {
          await this.journal.record(tx, { venueId: venue.id, actorId: userId, action: 'MENU_ITEM_DELETED', target: { type: 'menu_item', id: m.id, label: label(m) } });
          out.push({ id: m.id, ok: true, changed: true });
        }
        dropKeys = targets.flatMap((m) => m.imageKeys);
      } else if (input.action === 'move') {
        const category = this.targetCategory(all, input.category);
        let ordered = orderMenu(all);
        for (const m of targets) {
          if (categoryKey(m.category) === categoryKey(category) && JSON.stringify(m.category) === JSON.stringify(category)) {
            out.push({ id: m.id, ok: true, changed: false });
            continue;
          }
          const row = (await this.repo.update(tx, m.id, { category }, at))!;
          if (categoryKey(m.category) !== categoryKey(category)) ordered = placeAtEnd(ordered, row);
          await this.journal.record(tx, {
            venueId: venue.id,
            actorId: userId,
            action: 'MENU_ITEM_UPDATED',
            target: { type: 'menu_item', id: m.id, label: label(m) },
            changes: [{ field: 'category', before: m.category.ru, after: category.ru }],
          });
          out.push({ id: m.id, ok: true, changed: true });
        }
        await this.repo.setPositions(tx, renumber(ordered));
      } else {
        const stopped = input.action === 'stop';
        const name = stopped ? await this.repo.userName(userId, tx) : '';
        for (const m of targets) {
          const sameUntil = (m.stoppedUntil ? formatDbTime(m.stoppedUntil) : null) === (when.at ? formatDbTime(when.at.toISOString()) : null);
          if (m.stopped === stopped && (!stopped || sameUntil)) {
            out.push({ id: m.id, ok: true, changed: false });
            continue;
          }
          const row = (await this.repo.update(tx, m.id, this.stopFields(stopped, { id: userId, name }, when.at, at), at))!;
          const entry = this.stopEntry(venue.id, userId, m, row);
          if (entry) await this.journal.record(tx, entry);
          out.push({ id: m.id, ok: true, changed: true });
        }
      }
      return out;
    });
    for (const key of dropKeys) await this.media.delete(key);
    const order = new Map(ids.map((x, i) => [x, i]));
    results.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
    return { results, ...(await this.menu(userId, venue.id)) };
  }

  /** Names of the category a move goes to: an existing key, or names (joining a same-named category). */
  private targetCategory(all: MenuRow[], category: string | TextPatch | undefined): LocalizedString {
    const names = this.categoryNames(all);
    if (typeof category === 'string') {
      const found = names.get(category.trim());
      if (!found) throw badRequest('category_not_found');
      return found;
    }
    const wanted = mergeText(EMPTY_TEXT, category);
    const existing = names.get(categoryKey(wanted));
    const out = existing ? { ru: wanted.ru || existing.ru, en: wanted.en || existing.en, ro: wanted.ro || existing.ro } : wanted;
    const error = categoryError(out);
    if (error) throw badRequest(error);
    return out;
  }

  /** Renames a category in the languages given, on every dish of it, in one transaction. */
  async renameCategory(userId: string, id: string, key: string, name: TextPatch) {
    const { venue } = await this.venueFor(userId, id, 'venue.menu_edit');
    const at = this.now();
    await this.repo.transaction(async (tx) => {
      await this.repo.lockVenue(tx, venue.id);
      const all = await this.repo.menuOf(venue.id, tx);
      const names = this.categoryNames(all);
      const cur = names.get(key.trim());
      if (!cur) throw notFound('category_not_found');
      const next = mergeText(cur, name);
      const error = categoryError(next);
      if (error) throw badRequest(error);
      const nextKey = categoryKey(next);
      if (nextKey !== key.trim() && names.has(nextKey)) throw conflict('category_exists');
      const dishes = all.filter((m) => categoryKey(m.category) === key.trim() && JSON.stringify(m.category) !== JSON.stringify(next));
      if (!dishes.length) return;
      for (const m of dishes) await this.repo.update(tx, m.id, { category: next }, at);
      await this.journal.record(tx, {
        venueId: venue.id,
        actorId: userId,
        action: 'MENU_CATEGORY_RENAMED',
        target: { type: 'menu_item', label: next.ru || next.en || next.ro },
        changes: changesOf({ category: cur.ru, category_en: cur.en, category_ro: cur.ro }, { category: next.ru, category_en: next.en, category_ro: next.ro }),
      });
    });
    return this.menu(userId, venue.id);
  }

  /** Deletes a category with its dishes, or moves the dishes to the end of `moveTo` first. */
  async deleteCategory(userId: string, id: string, key: string, moveTo?: string) {
    const { venue } = await this.venueFor(userId, id, 'venue.menu_edit');
    const at = this.now();
    let dropKeys: string[] = [];
    await this.repo.transaction(async (tx) => {
      await this.repo.lockVenue(tx, venue.id);
      const all = await this.repo.menuOf(venue.id, tx);
      const names = this.categoryNames(all);
      const cur = names.get(key.trim());
      if (!cur) throw notFound('category_not_found');
      const dishes = orderMenu(all).filter((m) => categoryKey(m.category) === key.trim());
      if (moveTo !== undefined && moveTo !== '') {
        const target = names.get(moveTo.trim());
        if (!target) throw badRequest('category_not_found');
        if (categoryKey(target) === key.trim()) throw badRequest('same_category');
        let ordered = orderMenu(all);
        for (const m of dishes) {
          const row = (await this.repo.update(tx, m.id, { category: target }, at))!;
          ordered = placeAtEnd(ordered, row);
        }
        await this.repo.setPositions(tx, renumber(ordered));
        await this.journal.record(tx, {
          venueId: venue.id,
          actorId: userId,
          action: 'MENU_CATEGORY_DELETED',
          target: { type: 'menu_item', label: cur.ru || cur.en || cur.ro },
          changes: [{ field: 'category', before: cur.ru, after: target.ru }],
          note: `${dishes.length}`,
        });
      } else {
        await this.repo.delete(tx, dishes.map((m) => m.id));
        for (const m of dishes) {
          await this.journal.record(tx, { venueId: venue.id, actorId: userId, action: 'MENU_ITEM_DELETED', target: { type: 'menu_item', id: m.id, label: label(m) } });
        }
        await this.journal.record(tx, { venueId: venue.id, actorId: userId, action: 'MENU_CATEGORY_DELETED', target: { type: 'menu_item', label: cur.ru || cur.en || cur.ro }, note: `${dishes.length}` });
        dropKeys = dishes.flatMap((m) => m.imageKeys);
      }
    });
    for (const k of dropKeys) await this.media.delete(k);
    return this.menu(userId, venue.id);
  }

  /** Order of categories and of dishes inside them, in one transaction (BACKEND_TASKS №46). */
  async reorder(userId: string, id: string, request: OrderRequest) {
    const { venue } = await this.venueFor(userId, id, 'venue.menu_edit');
    const at = this.now();
    await this.repo.transaction(async (tx) => {
      await this.repo.lockVenue(tx, venue.id);
      const all = await this.repo.menuOf(venue.id, tx);
      const result = applyOrder(all, request);
      if ('error' in result) throw badRequest(result.error);
      for (const m of result.ordered) if (m.moveTo) await this.repo.update(tx, m.id, { category: m.moveTo }, at);
      const current = new Map(all.map((m) => [m.id, m.position]));
      const positions = renumber(result.ordered.map((m) => ({ id: m.id, position: current.get(m.id)! })));
      await this.repo.setPositions(tx, positions);
      if (positions.size) await this.journal.record(tx, { venueId: venue.id, actorId: userId, action: 'MENU_REORDERED', target: { type: 'menu_item', label: `${positions.size}` } });
    });
    return this.menu(userId, venue.id);
  }

  /** Uploaded dish photo (BACKEND_TASKS №26): a 600×600 square for lists and a 1200×800 one for the dish card. */
  async setPhoto(userId: string, id: string, itemId: string, data: Uint8Array) {
    const { venue } = await this.venueFor(userId, id, 'venue.menu_edit');
    await this.item(venue.id, itemId);
    const [square, wide] = await Promise.all([coverJpeg(data, 600, 600), coverJpeg(data, 1200, 800)]);
    const base = `menu/${venue.id}/${itemId}/${randomUUID()}`;
    const keys = [`${base}-sq.jpg`, `${base}-wide.jpg`];
    const [imageUrl, imageWideUrl] = await Promise.all([this.media.put(keys[0], 'image/jpeg', square), this.media.put(keys[1], 'image/jpeg', wide)]);
    const at = this.now();
    let old: string[] = [];
    try {
      const saved = await this.repo.transaction(async (tx) => {
        const cur = await this.item(venue.id, itemId, tx);
        old = cur.imageKeys;
        const row = (await this.repo.update(tx, cur.id, { imageUrl, imageWideUrl, imageKeys: keys }, at))!;
        await this.journal.record(tx, {
          venueId: venue.id,
          actorId: userId,
          action: 'MENU_ITEM_UPDATED',
          target: { type: 'menu_item', id: row.id, label: label(row) },
          changes: [{ field: 'image_url', before: cur.imageUrl, after: imageUrl }],
        });
        return row;
      });
      for (const key of old) await this.media.delete(key);
      return presentOwnerMenuItem(saved);
    } catch (error) {
      for (const key of keys) await this.media.delete(key);
      throw error;
    }
  }

  /** Removes the photo (an uploaded one from storage too). */
  async deletePhoto(userId: string, id: string, itemId: string) {
    const { venue } = await this.venueFor(userId, id, 'venue.menu_edit');
    const at = this.now();
    let old: string[] = [];
    const saved = await this.repo.transaction(async (tx) => {
      const cur = await this.item(venue.id, itemId, tx);
      if (!cur.imageUrl && !cur.imageKeys.length) return cur;
      old = cur.imageKeys;
      const row = (await this.repo.update(tx, cur.id, { imageUrl: '', imageWideUrl: '', imageKeys: [] }, at))!;
      await this.journal.record(tx, {
        venueId: venue.id,
        actorId: userId,
        action: 'MENU_ITEM_UPDATED',
        target: { type: 'menu_item', id: row.id, label: label(row) },
        changes: [{ field: 'image_url', before: cur.imageUrl, after: '' }],
      });
      return row;
    });
    for (const key of old) await this.media.delete(key);
    return presentOwnerMenuItem(saved);
  }

  /** Job: dishes stopped until a time that has come go back on the menu (journalled as the system). */
  async resumeDue(): Promise<number> {
    const at = this.now();
    return this.repo.transaction(async (tx) => {
      const due = await this.repo.dueStops(tx, at);
      for (const m of due) {
        const row = (await this.repo.update(tx, m.id, { ...NOT_STOPPED }, at))!;
        await this.journal.record(tx, {
          venueId: m.venueId,
          actorId: '',
          action: 'MENU_ITEM_RESUMED',
          target: { type: 'menu_item', id: m.id, label: label(m) },
          changes: [{ field: 'stopped', before: true, after: false }],
          note: 'auto',
        });
        if (!row) this.logger.warn(`resume ${m.id}: row vanished`);
      }
      return due.length;
    });
  }
}
