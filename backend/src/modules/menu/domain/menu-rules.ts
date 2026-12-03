// Pure rules of a venue menu: validation, partial updates, languages, order, stop-list times
// (BACKEND_TASKS №24, №26, №46–48).
import type { LocalizedString } from '../../../database/schema/columns.js';
import { venueLocalParts, venueLocalTime } from '../../../core/time/time.js';
import { DEFAULT_OPENING_HOURS, hoursOnWeekday, weekdayOf } from '../../catalog/domain/opening-hours.js';

export const MENU_LANGS = ['ru', 'en', 'ro'] as const;
export type MenuLang = (typeof MENU_LANGS)[number];

/** Allergen codes the guest dish card can name (the same list as the web dish popup). */
export const ALLERGEN_CODES = ['gluten', 'milk', 'eggs', 'fish', 'crustaceans', 'molluscs', 'soy', 'nuts', 'peanuts', 'celery', 'mustard', 'sesame', 'sulphites'] as const;

export const LIMITS = {
  priceMin: 1,
  priceMax: 100_000,
  portionMax: 10_000,
  name: 120,
  category: 60,
  description: 1000,
  ingredients: 1000,
  tags: 10,
  tag: 30,
  imageUrl: 2048,
  bulkItems: 500,
} as const;

export const EMPTY_TEXT: LocalizedString = { ru: '', en: '', ro: '' };

/** Some languages of a text: a PATCH changes only the languages it names. */
export type TextPatch = Partial<LocalizedString>;

/** Languages from the patch over the current text, trimmed; null / missing keep the current text. */
export function mergeText(current: LocalizedString | null | undefined, patch: TextPatch | undefined): LocalizedString {
  const base = { ...EMPTY_TEXT, ...current };
  const out = { ...base };
  for (const lang of MENU_LANGS) {
    const v = patch?.[lang];
    if (typeof v === 'string') out[lang] = v.trim();
  }
  return out;
}

export const isBlank = (t: LocalizedString | null | undefined): boolean => !t || MENU_LANGS.every((l) => !t[l]?.trim());

/** The key a category is known by: its Russian name, else English, else Romanian (as the cabinet groups). */
export function categoryKey(category: LocalizedString | null | undefined): string {
  return (category?.ru ?? '').trim() || (category?.en ?? '').trim() || (category?.ro ?? '').trim();
}

/** Languages in which a dish has no own name (or no own description while it has one in another language). */
export function missingTranslations(item: { name: LocalizedString; description: LocalizedString }): MenuLang[] {
  const hasDescription = !isBlank(item.description);
  return MENU_LANGS.filter((l) => !item.name[l]?.trim() || (hasDescription && !item.description[l]?.trim()));
}

/** Order of languages to try for `lang`: itself, then Russian, then the rest. */
function chain(lang: MenuLang): MenuLang[] {
  return [lang, ...(['ru', 'en', 'ro'] as const).filter((l) => l !== lang)];
}

/** Text in `lang`, else Russian, else any language; '' when the text is empty everywhere. */
export function textIn(value: LocalizedString | null | undefined, lang: MenuLang): string {
  for (const l of chain(lang)) {
    const v = value?.[l]?.trim();
    if (v) return v;
  }
  return '';
}

/** Every language filled (an empty one falls back to Russian), so older clients never show a blank name. */
export function withFallback(value: LocalizedString | null | undefined): LocalizedString {
  return { ru: textIn(value, 'ru'), en: textIn(value, 'en'), ro: textIn(value, 'ro') };
}

/** `?lang=` when valid, else the first supported language of Accept-Language, else Russian. */
export function resolveLang(query: string | undefined, acceptLanguage: string | undefined): MenuLang {
  const q = query?.trim().toLowerCase().slice(0, 2);
  if (q && (MENU_LANGS as readonly string[]).includes(q)) return q as MenuLang;
  const ranked = (acceptLanguage ?? '')
    .split(',')
    .map((part, i) => {
      const [tag, ...params] = part.trim().split(';');
      const qv = params.map((p) => /^\s*q=([\d.]+)\s*$/.exec(p)?.[1]).find(Boolean);
      return { lang: tag.trim().toLowerCase().slice(0, 2), q: qv === undefined ? 1 : Number(qv), i };
    })
    .filter((x) => x.q > 0 && (MENU_LANGS as readonly string[]).includes(x.lang))
    .sort((a, b) => b.q - a.q || a.i - b.i);
  return (ranked[0]?.lang as MenuLang | undefined) ?? 'ru';
}

/** A dish as stored (the fields the rules look at). */
export type DishFields = {
  category: LocalizedString;
  name: LocalizedString;
  description: LocalizedString;
  ingredients: LocalizedString | null;
  allergens: string[];
  price: number;
  weightG: number;
  volumeMl: number;
  imageUrl: string;
  tags: string[];
};

/** Who may host a dish photo: an https link or our own uploads. */
export function validImageUrl(url: string, ownMedia: (url: string) => boolean = () => false): boolean {
  if (!url) return true;
  if (url.length > LIMITS.imageUrl || /\s/.test(url)) return false;
  if (url.startsWith('/uploads/') || ownMedia(url)) return true;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !!u.hostname;
  } catch {
    return false;
  }
}

const tooLong = (t: LocalizedString | null | undefined, max: number) => !!t && MENU_LANGS.some((l) => (t[l] ?? '').length > max);

/** A category name's broken rule as an error code, or null. */
export function categoryError(c: LocalizedString): string | null {
  if (isBlank(c)) return 'category_required';
  if (tooLong(c, LIMITS.category)) return 'category_too_long';
  return null;
}

/** The first broken rule of a dish as an error code, or null. */
export function dishError(d: DishFields, ownMedia?: (url: string) => boolean): string | null {
  if (isBlank(d.name)) return 'name_required';
  if (tooLong(d.name, LIMITS.name)) return 'name_too_long';
  const category = categoryError(d.category);
  if (category) return category;
  if (tooLong(d.description, LIMITS.description) || tooLong(d.ingredients, LIMITS.ingredients)) return 'description_too_long';
  if (!Number.isInteger(d.price) || d.price < LIMITS.priceMin || d.price > LIMITS.priceMax) return 'invalid_price';
  for (const v of [d.weightG, d.volumeMl]) if (!Number.isInteger(v) || v < 0 || v > LIMITS.portionMax) return 'invalid_portion';
  if (d.allergens.some((a) => !(ALLERGEN_CODES as readonly string[]).includes(a))) return 'invalid_allergen';
  if (d.tags.length > LIMITS.tags || d.tags.some((t) => !t.trim() || t.length > LIMITS.tag)) return 'invalid_tags';
  if (!validImageUrl(d.imageUrl, ownMedia)) return 'invalid_image_url';
  return null;
}

// ---------- Order (№46) ----------

type Orderable = { id: string; position: number; category: LocalizedString };

/**
 * The menu in display order: dishes by position (unplaced ones, position 0, after them by id), then
 * grouped so each category is one block, categories in the order of their first dish.
 */
export function orderMenu<T extends Orderable>(items: T[]): T[] {
  const sorted = [...items].sort((a, b) => {
    if ((a.position === 0) !== (b.position === 0)) return a.position === 0 ? 1 : -1;
    if (a.position !== b.position) return a.position - b.position;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  const groups = new Map<string, T[]>();
  for (const item of sorted) {
    const key = categoryKey(item.category);
    const list = groups.get(key);
    if (list) list.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.values()].flat();
}

/** Positions 1…n for the ordered menu: only the dishes whose position changes. */
export function renumber(ordered: Array<{ id: string; position: number }>): Map<string, number> {
  const changed = new Map<string, number>();
  ordered.forEach((item, i) => {
    if (item.position !== i + 1) changed.set(item.id, i + 1);
  });
  return changed;
}

/** `item` moved to the end of its category block (a new category goes last). */
export function placeAtEnd<T extends Orderable>(ordered: T[], item: T): T[] {
  const rest = ordered.filter((i) => i.id !== item.id);
  const key = categoryKey(item.category);
  let last = -1;
  rest.forEach((i, idx) => {
    if (categoryKey(i.category) === key) last = idx;
  });
  if (last === -1) return [...rest, item];
  return [...rest.slice(0, last + 1), item, ...rest.slice(last + 1)];
}

export type OrderRequest = Array<{ key: string; item_ids: string[] }>;

/**
 * The menu after an owner's order: categories in the listed order, dishes in each in the listed order.
 * A dish listed under another category moves there. Categories and dishes left out keep their order
 * after the listed ones. Returns the new order, or an error code.
 */
export function applyOrder<T extends Orderable>(
  current: T[],
  request: OrderRequest,
): { ordered: Array<T & { moveTo?: LocalizedString }> } | { error: string } {
  const ordered = orderMenu(current);
  const byId = new Map(ordered.map((i) => [i.id, i]));
  const names = new Map<string, LocalizedString>();
  for (const i of ordered) if (!names.has(categoryKey(i.category))) names.set(categoryKey(i.category), i.category);
  const seenKeys = new Set<string>();
  const seenIds = new Set<string>();
  const out: Array<T & { moveTo?: LocalizedString }> = [];
  for (const c of request) {
    const key = c.key.trim();
    if (!names.has(key)) return { error: 'category_not_found' };
    if (seenKeys.has(key)) return { error: 'duplicate_category' };
    seenKeys.add(key);
    for (const id of c.item_ids) {
      const item = byId.get(id);
      if (!item) return { error: 'item_not_found' };
      if (seenIds.has(id)) return { error: 'duplicate_item' };
      seenIds.add(id);
      out.push(categoryKey(item.category) === key ? item : { ...item, moveTo: names.get(key)! });
    }
    // Dishes of this category the request did not list stay at its end.
    for (const item of ordered) if (!seenIds.has(item.id) && categoryKey(item.category) === key && !request.some((r) => r.item_ids.includes(item.id))) {
      seenIds.add(item.id);
      out.push(item);
    }
  }
  for (const item of ordered) if (!seenIds.has(item.id)) out.push(item);
  // Dishes moved into a category join its block; an unlisted category emptied by moves disappears.
  return { ordered: orderMenu(out.map((item, i) => ({ ...item, category: item.moveTo ?? item.category, position: i + 1 }))) as Array<T & { moveTo?: LocalizedString }> };
}

// ---------- Stop list (№48) ----------

/** The next time the venue opens after `now` (by its opening hours, venue time zone), at most 8 days ahead. */
export function nextOpening(hoursText: string | null | undefined, now: Date): Date {
  const today = venueLocalParts(now);
  for (let offset = 0; offset <= 8; offset++) {
    const day = new Date(Date.UTC(today.year, today.month - 1, today.day + offset));
    const local = { year: day.getUTCFullYear(), month: day.getUTCMonth() + 1, day: day.getUTCDate() };
    const hours = hoursOnWeekday(hoursText, weekdayOf(local));
    if (!hours) continue;
    const opens = venueLocalTime(local.year, local.month, local.day, hours.openMin);
    if (opens.getTime() > now.getTime()) return opens;
  }
  const day = new Date(Date.UTC(today.year, today.month - 1, today.day + 1));
  return venueLocalTime(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), DEFAULT_OPENING_HOURS.openMin);
}

export const MAX_STOP_DAYS = 14;

/**
 * When a stopped dish comes back: 'end_of_day' = the next opening of the venue, an ISO time = then
 * (in the future, at most 14 days ahead), null / missing = until resumed by hand. Error code when invalid.
 */
export function stopUntil(until: string | null | undefined, now: Date, hoursText: string | null | undefined): { at: Date | null } | { error: string } {
  if (until === undefined || until === null || until === '') return { at: null };
  if (until === 'end_of_day') return { at: nextOpening(hoursText, now) };
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/i.test(until)) return { error: 'invalid_until' };
  const at = new Date(until);
  if (Number.isNaN(at.getTime()) || at.getTime() <= now.getTime()) return { error: 'invalid_until' };
  if (at.getTime() > now.getTime() + MAX_STOP_DAYS * 86_400_000) return { error: 'invalid_until' };
  return { at };
}
