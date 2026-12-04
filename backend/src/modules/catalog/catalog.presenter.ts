// Database rows → the JSON the Go API returns (same field names, omitempty fields left out).
import type { LocalizedString } from '../../database/schema/columns.js';
import { formatDbTime } from '../../core/time/time.js';
import { type MenuLang, orderMenu, textIn, withFallback } from '../menu/domain/menu-rules.js';
import type { ApplicationRecord, CityRecord, MenuItemRecord, TableRecord, VenueRecord } from './catalog.repository.js';
import {
  DEFAULT_BOOKING_INTERVAL_MIN,
  DEFAULT_HOLD_MINUTES,
  DEFAULT_MAX_VISIT_DURATION_MIN,
  DEFAULT_VISIT_DURATION_MIN,
  bookingDisabledReason,
  freeCancelBefore,
  horizonDays,
  lateArrivalLimit,
  minNotice,
  noShowLimit,
  noShowLimitAction,
  partyLimits,
  preorderLead,
  turnoverBuffer,
} from './domain/booking-rules.js';

const EMPTY: LocalizedString = { ru: '', en: '', ro: '' };
/** Go's omitempty: drop empty strings, empty lists, false and undefined. */
const omitEmpty = <T extends Record<string, unknown>>(o: T): Partial<T> =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && v !== null && !(Array.isArray(v) && v.length === 0))) as Partial<T>;

export function presentCity(c: CityRecord) {
  return { id: c.id, slug: c.slug, name: c.name, available: c.available, country: c.country, center: c.center, bounds: c.bounds };
}

export function presentVenue(v: VenueRecord) {
  return {
    id: v.id,
    city_id: v.cityId,
    name: v.name,
    description: v.description,
    cuisine: v.cuisine,
    rating: v.rating,
    review_count: v.reviewCount,
    price_level: v.priceLevel,
    address: v.address,
    lat: v.lat,
    lng: v.lng,
    average_check: v.averageCheck,
    open_now: v.openNow,
    free_tables: v.freeTables,
    // BACKEND_TASKS №60: whether guests can book online, and why not.
    table_count: v.tableCount,
    bookable: bookingDisabledReason(v) === null,
    booking_disabled_reason: bookingDisabledReason(v),
    image_url: v.imageUrl,
    ...omitEmpty({ venue_type: v.venueType, photo_urls: v.photoUrls, phone: v.phone, website: v.website, google_place_id: v.googlePlaceId, reviews: v.reviews }),
    alcohol_license_valid: v.alcoholLicense,
    session_start_before_min: v.sessionStartBeforeMin,
    release_before_min: v.releaseBeforeMin,
    booking_interval_min: v.bookingIntervalMin,
    hold_minutes: v.holdMinutes,
    // The value in force: an unset rule shows its default, so 0 always means zero minutes.
    max_late_arrival_min: lateArrivalLimit(v),
    visit_duration_min: v.visitDurationMin,
    max_visit_duration_min: v.maxVisitDurationMin,
    allow_preorder: v.allowPreorder,
    preorder_lead_min: preorderLead(v),
    // From this many guests a booking waits for the venue to confirm it (PENDING); null = confirmed at once.
    confirm_min_guests: v.confirmMinGuests,
    // BACKEND_TASKS №39–41, the values in force.
    booking_horizon_days: horizonDays(v),
    min_notice_min: minNotice(v),
    min_party_size: partyLimits(v).min,
    max_party_size: partyLimits(v).max,
    turnover_buffer_min: turnoverBuffer(v),
    free_cancel_before_min: freeCancelBefore(v),
    // BACKEND_TASKS №41: values in force (limit 1–20; action never omitted).
    no_show_limit: noShowLimit(v),
    no_show_limit_action: noShowLimitAction(v),
    // A booking deposit in MDL (BACKEND_TASKS №41); taken only when an online payment provider is connected.
    deposit_amount: v.depositAmount ?? 0,
    ...omitEmpty({ hours_text: v.hoursText, features: v.features }),
    // Structured hours by weekday with dated exceptions (BACKEND_TASKS №32), when the owner set them.
    ...(v.openingHours ? { opening_hours: v.openingHours } : {}),
    // Banquet contacts (BACKEND_TASKS №62): phone for events and a Telegram login without '@'.
    ...omitEmpty({ event_phone: v.eventPhone, event_telegram: v.eventTelegram }),
  };
}

/** Preview of a not yet published application, as venueFromApplicationLocked in Go. */
export function venueFromApplication(app: ApplicationRecord): VenueRecord {
  const or = (v: number, d: number) => v || d;
  return {
    id: app.id,
    cityId: app.cityId || 'city-balti',
    name: app.name,
    description: app.description,
    cuisine: app.cuisine ?? [],
    venueType: app.venueType ?? '',
    rating: 0,
    reviewCount: 0,
    priceLevel: app.priceLevel,
    address: app.address,
    lat: app.lat,
    lng: app.lng,
    averageCheck: app.averageCheck,
    openNow: true,
    imageUrl: app.coverUrl && app.photoUrls.includes(app.coverUrl) ? app.coverUrl : (app.photoUrls[0] ?? ''),
    photoUrls: app.photoUrls,
    phone: '',
    website: app.website,
    googlePlaceId: '',
    reviews: [],
    alcoholLicense: false,
    sessionStartBeforeMin: or(app.sessionStartBeforeMin, 60),
    releaseBeforeMin: or(app.releaseBeforeMin, 15),
    bookingIntervalMin: or(app.bookingIntervalMin, DEFAULT_BOOKING_INTERVAL_MIN),
    holdMinutes: or(app.holdMinutes, DEFAULT_HOLD_MINUTES),
    maxLateArrivalMin: app.maxLateArrivalMin || null,
    visitDurationMin: or(app.visitDurationMin, DEFAULT_VISIT_DURATION_MIN),
    maxVisitDurationMin: or(app.maxVisitDurationMin, DEFAULT_MAX_VISIT_DURATION_MIN),
    allowPreorder: app.allowPreorder,
    preorderLeadMin: null,
    confirmMinGuests: null,
    bookingPaused: false,
    bookingPausedReason: '',
    suspendedAt: null,
    suspendReason: '',
    waitlistCallMin: null,
    bookingHorizonDays: null,
    minNoticeMin: null,
    minPartySize: null,
    maxPartySize: null,
    turnoverBufferMin: null,
    freeCancelBeforeMin: null,
    noShowLimit: null,
    noShowLimitAction: null,
    depositAmount: 0,
    totalSeats: 0,
    hoursText: '',
    openingHours: app.openingHours,
    floorLayout: app.floorLayout,
    eventPhone: app.eventPhone,
    eventTelegram: app.eventTelegram,
    features: [],
    freeTables: 0,
    tableCount: 0,
    // Rules the owner set before publication (BACKEND_TASKS №37) over the defaults above.
    ...app.bookingRules,
    preview: true,
  };
}

/** Public table (no QR token). */
export function presentTable(t: TableRecord) {
  return {
    id: t.id,
    venue_id: t.venueId,
    number: t.number,
    seats: t.seats,
    status: t.status,
    ...omitEmpty({
      occupied_since: t.occupiedSince ? formatDbTime(t.occupiedSince) : undefined,
      reserved_for: t.reservedFor ? formatDbTime(t.reservedFor) : undefined,
      reservation_id: t.reservationId ?? undefined,
    }),
    x: t.x,
    y: t.y,
    zone: t.zone || 'hall',
  };
}

export function presentMenuItem(m: MenuItemRecord) {
  return {
    id: m.id,
    venue_id: m.venueId,
    category: m.category,
    name: m.name,
    description: m.description,
    // Go's omitempty does not drop a struct: ingredients is always present.
    ingredients: m.ingredients ?? EMPTY,
    ...omitEmpty({ allergens: m.allergens }),
    price: m.price,
    ...omitEmpty({ weight_g: m.weightG || undefined, volume_ml: m.volumeMl || undefined, image_url: m.imageUrl, image_wide_url: m.imageWideUrl }),
    contains_alcohol: m.containsAlcohol,
    requires_age_18: m.requiresAge18,
    ...omitEmpty({ tags: m.tags, position: m.position || undefined }),
    stopped: m.stopped,
  };
}

/**
 * A dish as guests get it (BACKEND_TASKS №24): an untranslated language falls back to Russian, so
 * no client shows a blank name, and `display` holds the texts in the asked language with the
 * language the name really is in (`lang` ≠ asked = not translated yet).
 */
export function presentPublicMenuItem(m: MenuItemRecord, lang: MenuLang = 'ru') {
  const base = presentMenuItem(m);
  const ingredients = m.ingredients ?? EMPTY;
  const nameLang = ([lang, 'ru', 'en', 'ro'] as const).find((l) => m.name[l]?.trim()) ?? lang;
  return {
    ...base,
    category: withFallback(m.category),
    name: withFallback(m.name),
    description: withFallback(m.description),
    ingredients: withFallback(ingredients),
    display: {
      lang: nameLang,
      name: textIn(m.name, lang),
      description: textIn(m.description, lang),
      ingredients: textIn(ingredients, lang),
      category: textIn(m.category, lang),
    },
  };
}

/** Display order: by position, each category one block in the order of its first dish (BACKEND_TASKS №46). */
export function sortMenu<T extends { position: number; id: string; category: LocalizedString }>(items: T[]): T[] {
  return orderMenu(items);
}
