// Restaurant application rules, ported from store/memory.go (UpdateApplication,
// applicationComplete) and ops.go (profile change requests).
import type { LocalizedString } from '../../../database/schema/columns.js';
import type { OpeningHoursSpec } from '../../../database/schema/catalog.js';
import type { ApplicationPatch } from '../../../database/schema/restaurant.js';
import { hoursTextOf, normalizeOpeningHours, openingHoursProblem } from '../../catalog/domain/opening-hours.js';
import { isVenueType } from '../../venue-roles/domain/role-presets.js';

export const MAX_APPLICATION_PHOTOS = 8;
export const MOLDOVA = { south: 45.45, west: 26.6, north: 48.55, east: 30.2 };
const EMAIL = /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[^\s@<>()[\],;:"]+$/;

/** The profile fields of an application as stored. */
export type Profile = {
  name: LocalizedString;
  description: LocalizedString;
  address: LocalizedString;
  cuisine: string[];
  venueType: string;
  phone: string;
  email: string;
  website: string;
  cityId: string;
  lat: number;
  lng: number;
  priceLevel: number;
  averageCheck: number;
  hoursText: string;
  photoUrls: string[];
  /** BACKEND_TASKS №32: structured hours; hours_text is built from them. */
  openingHours: OpeningHoursSpec | null;
  /** BACKEND_TASKS №62: banquet contacts. */
  eventPhone: string;
  eventTelegram: string;
};

/** A phone as people type it: digits, spaces, +, -, parentheses; 6–20 digits. */
export function validPhone(phone: string): boolean {
  return /^[+\d\s()-]{6,32}$/.test(phone) && (phone.match(/\d/g)?.length ?? 0) >= 6 && (phone.match(/\d/g)?.length ?? 0) <= 20;
}

/** A Telegram login without '@' (5–32 letters, digits, underscores). */
export function validTelegram(login: string): boolean {
  return /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(login);
}

/** "@seatiko" or "https://t.me/seatiko" → "seatiko"; anything else as typed (trimmed). */
export function telegramLogin(raw: string): string {
  return raw.trim().replace(/^(https?:\/\/)?(t\.me|telegram\.me)\//i, '').replace(/^@/, '');
}

/** The photo shown first: the chosen cover while it is still one of the photos, else the first photo (BACKEND_TASKS №25). */
export function coverOf(a: { coverUrl: string; photoUrls: string[] }): string {
  return a.coverUrl && a.photoUrls.includes(a.coverUrl) ? a.coverUrl : (a.photoUrls[0] ?? '');
}

/** A new order of the same photos (every photo exactly once), else false. */
export function validPhotoOrder(current: string[], order: string[]): boolean {
  return order.length === current.length && new Set(order).size === order.length && order.every((url) => current.includes(url));
}

const sameText = (a: LocalizedString, b: LocalizedString) => a.ru === b.ru && a.en === b.en && a.ro === b.ro;
const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i]);
const filled = (s: LocalizedString) => Boolean(s.ru.trim() || s.en.trim() || s.ro.trim());

export function validEmail(email: string): boolean {
  return EMAIL.test(email.trim());
}

/** http(s) URL with a host. */
export function validWebsite(url: string): boolean {
  try {
    const u = new URL(url);
    return (u.protocol === 'http:' || u.protocol === 'https:') && Boolean(u.host);
  } catch {
    return false;
  }
}

/** Field checks of an owner's edit; `knownCity` tells whether a Moldovan city id exists. False = invalid_fields. */
export function validPatch(p: ApplicationPatch, current: Pick<Profile, 'cityId'>, knownCity: (id: string) => boolean): boolean {
  if (p.venue_type !== undefined && p.venue_type !== '' && !isVenueType(p.venue_type)) return false;
  if (p.email && !validEmail(p.email)) return false;
  if (p.website && !validWebsite(p.website)) return false;
  if (p.city_id !== undefined && p.city_id !== current.cityId && !knownCity(p.city_id)) return false;
  if (p.lat !== undefined && (p.lat < -90 || p.lat > 90)) return false;
  if (p.lng !== undefined && (p.lng < -180 || p.lng > 180)) return false;
  if (p.price_level !== undefined && (p.price_level < 1 || p.price_level > 3)) return false;
  if (p.average_check !== undefined && p.average_check < 0) return false;
  if (p.event_phone && !validPhone(p.event_phone)) return false;
  if (p.event_telegram && !validTelegram(telegramLogin(p.event_telegram))) return false;
  if (p.opening_hours && openingHoursProblem(p.opening_hours)) return false;
  return true;
}

/** One profile change for the activity journal: "was → became" (BACKEND_TASKS №34). */
export type ProfileChange = { field: string; before: unknown; after: unknown };

/**
 * Applies a patch; returns the new profile, the stable keys of what changed and the changes with their
 * values (for the activity journal). The map point is one `location` change of { lat, lng }.
 */
export function applyPatch(cur: Profile, p: ApplicationPatch): { next: Profile; changed: string[]; changes: ProfileChange[] } {
  const next = { ...cur };
  const changed: string[] = [];
  const changes: ProfileChange[] = [];
  const set = <K extends keyof Profile>(key: K, value: Profile[K] | undefined, label: string, same: (a: Profile[K], b: Profile[K]) => boolean) => {
    if (value === undefined || same(cur[key], value)) return;
    next[key] = value;
    changed.push(label);
    if (label !== 'latitude' && label !== 'longitude') changes.push({ field: label, before: cur[key], after: value });
  };
  const eq = <T>(a: T, b: T) => a === b;
  set('name', p.name, 'name', sameText);
  set('description', p.description, 'description', sameText);
  set('address', p.address, 'address', sameText);
  set('cuisine', p.cuisine, 'cuisine', sameList);
  set('venueType', p.venue_type, 'venue_type', eq);
  set('phone', p.phone, 'phone', eq);
  set('email', p.email, 'email', eq);
  set('website', p.website, 'website', eq);
  set('cityId', p.city_id || undefined, 'city', eq);
  set('lat', p.lat, 'latitude', eq);
  set('lng', p.lng, 'longitude', eq);
  set('priceLevel', p.price_level, 'price_level', eq);
  set('averageCheck', p.average_check, 'average_check', eq);
  if (p.opening_hours === undefined && p.hours_text !== undefined && p.hours_text !== cur.hoursText && cur.openingHours) {
    // A new free-text line replaces the structured hours it no longer matches (older clients).
    set('openingHours', null, 'opening_hours', (a, b) => a === b);
  }
  set('hoursText', p.opening_hours ? undefined : p.hours_text, 'hours', eq);
  if (p.opening_hours) {
    const hours = normalizeOpeningHours(p.opening_hours);
    set('openingHours', hours, 'opening_hours', (a, b) => JSON.stringify(a) === JSON.stringify(b));
    // Older clients read hours_text: it follows the structured hours.
    set('hoursText', hoursTextOf(hours), 'hours', eq);
  }
  set('eventPhone', p.event_phone?.trim(), 'event_phone', eq);
  set('eventTelegram', p.event_telegram !== undefined ? telegramLogin(p.event_telegram) : undefined, 'event_telegram', eq);
  if (next.lat !== cur.lat || next.lng !== cur.lng) {
    // Keep the journal in the order of the form: the point sits after the city.
    const at = changes.findIndex((c) => ['price_level', 'average_check', 'hours'].includes(c.field));
    const point = { field: 'location', before: { lat: cur.lat, lng: cur.lng }, after: { lat: next.lat, lng: next.lng } };
    if (at < 0) changes.push(point);
    else changes.splice(at, 0, point);
  }
  // Photos of a change request (BACKEND_TASKS №49): one journal change per photo taken down or added.
  if (p.add_photos?.length || p.remove_photos?.length) {
    const removed = new Set(p.remove_photos ?? []);
    const kept = cur.photoUrls.filter((url) => !removed.has(url));
    const added = [...new Set(p.add_photos ?? [])].filter((url) => !kept.includes(url));
    const photos = [...kept, ...added];
    if (!sameList(photos, cur.photoUrls)) {
      next.photoUrls = photos;
      changed.push('photos');
      for (const url of cur.photoUrls) if (removed.has(url)) changes.push({ field: 'photos', before: url, after: null });
      for (const url of added) changes.push({ field: 'photos', before: null, after: url });
    }
  }
  return { next, changed, changes };
}

/** Everything a venue needs before moderation (applicationComplete). */
export function applicationComplete(a: Profile): boolean {
  const inMoldova = a.lat >= MOLDOVA.south && a.lat <= MOLDOVA.north && a.lng >= MOLDOVA.west && a.lng <= MOLDOVA.east;
  return (
    filled(a.name) &&
    filled(a.description) &&
    filled(a.address) &&
    a.cuisine.length > 0 &&
    a.phone.trim() !== '' &&
    validEmail(a.email) &&
    a.hoursText.trim() !== '' &&
    inMoldova &&
    a.photoUrls.length > 0
  );
}

/** Admin moves: UNDER_REVIEW, APPROVED or REJECTED (with a reason). */
export const REVIEW_STATUSES = ['UNDER_REVIEW', 'APPROVED', 'REJECTED'] as const;

/**
 * Statuses an admin may review from: submitted and not yet published. A draft was never
 * checked for completeness, a rejected one is back with the owner, a published one changes
 * only through change requests.
 */
export const REVIEWABLE_STATUSES = ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED'] as const;
export const canReview = (status: string) => (REVIEWABLE_STATUSES as readonly string[]).includes(status);

/**
 * A change request for a published venue: the same field checks as an owner's edit, and the
 * fields guests rely on (name, address, phone) cannot be emptied.
 */
export function validChangeRequest(p: ApplicationPatch, current: Pick<Profile, 'cityId'>, knownCity: (id: string) => boolean): boolean {
  if (!validPatch(p, current, knownCity)) return false;
  if (p.name !== undefined && !filled(p.name)) return false;
  if (p.address !== undefined && !filled(p.address)) return false;
  if (p.phone !== undefined && !p.phone.trim()) return false;
  return true;
}

/**
 * The photos of a change request: only published photos may be taken down, only photos uploaded for a
 * request of this venue (`isUpload`) added, and the venue keeps between one and MAX_APPLICATION_PHOTOS.
 */
export function photoChangeProblem(p: ApplicationPatch, current: string[], isUpload: (url: string) => boolean): 'invalid_photos' | 'max_photos' | 'photo_required' | null {
  const add = p.add_photos ?? [];
  const remove = p.remove_photos ?? [];
  if (!add.length && !remove.length) return null;
  if (remove.some((url) => !current.includes(url)) || add.some((url) => !isUpload(url) || current.includes(url))) return 'invalid_photos';
  if (new Set(add).size !== add.length || new Set(remove).size !== remove.length) return 'invalid_photos';
  const total = current.filter((url) => !remove.includes(url)).length + add.length;
  if (total > MAX_APPLICATION_PHOTOS) return 'max_photos';
  if (total < 1) return 'photo_required';
  return null;
}

/** Profile fields a venue row has too (email and photos stay on the application). */
export type VenueProfile = Omit<Profile, 'email' | 'photoUrls'>;

/** Venue columns behind the change keys of applyPatch. */
const VENUE_FIELD: Record<string, keyof VenueProfile> = {
  name: 'name',
  description: 'description',
  address: 'address',
  cuisine: 'cuisine',
  venue_type: 'venueType',
  phone: 'phone',
  website: 'website',
  city: 'cityId',
  latitude: 'lat',
  longitude: 'lng',
  price_level: 'priceLevel',
  average_check: 'averageCheck',
  hours: 'hoursText',
  opening_hours: 'openingHours',
  event_phone: 'eventPhone',
  event_telegram: 'eventTelegram',
};

/** Only what a change request changed, for the live venue: other venue fields keep their values. */
export function venueChanges(next: Profile, changed: string[]): Partial<VenueProfile> {
  const patch: Partial<Record<keyof VenueProfile, unknown>> = {};
  for (const key of changed) {
    const field = VENUE_FIELD[key];
    if (field) patch[field] = next[field];
  }
  return patch as Partial<VenueProfile>;
}
export const reviewAction = (status: string) =>
  status === 'APPROVED' ? 'APPLICATION_APPROVED' : status === 'REJECTED' ? 'APPLICATION_REJECTED' : 'REVIEW_STARTED';

/** Starting floor plan of a published venue without tables of its own. */
export const DEFAULT_LAYOUT = [
  { x: 0.18, y: 0.22, seats: 2, zone: 'hall' },
  { x: 0.43, y: 0.22, seats: 4, zone: 'hall' },
  { x: 0.72, y: 0.22, seats: 4, zone: 'hall' },
  { x: 0.22, y: 0.5, seats: 4, zone: 'hall' },
  { x: 0.52, y: 0.5, seats: 6, zone: 'hall' },
  { x: 0.28, y: 0.35, seats: 2, zone: 'terrace' },
  { x: 0.55, y: 0.4, seats: 4, zone: 'terrace' },
  { x: 0.78, y: 0.55, seats: 4, zone: 'street' },
  { x: 0.42, y: 0.7, seats: 6, zone: 'street' },
];
