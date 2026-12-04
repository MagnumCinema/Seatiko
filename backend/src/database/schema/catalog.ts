import { boolean, doublePrecision, index, integer, jsonb, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { coord, localized, textList, ts } from './columns.js';

export const cities = pgTable('cities', {
  id: text().primaryKey(),
  slug: text().notNull().unique(),
  name: localized('name').notNull(),
  available: boolean().notNull().default(false),
  country: text().notNull().default('MD'),
  center: jsonb().$type<{ lat: number; lng: number }>().notNull(),
  bounds: jsonb().$type<{ south: number; west: number; north: number; east: number }>().notNull(),
});

/** A bar or kitchen on the floor plan, in fractions 0..1 of the 16:10 hall (BACKEND_TASKS №28). */
export type FloorRect = { x: number; y: number; w: number; h: number };
export type FloorWall = 'top' | 'right' | 'bottom' | 'left';
/** One zone of the floor plan: null = no bar / kitchen there. */
export type FloorZoneLayout = { bar: FloorRect | null; kitchen: FloorRect | null; entrance: { side: FloorWall; at: number } };
/**
 * Bar, kitchen and entrance per zone and the tables turned by 90° (by number), exactly as the web
 * editor stores it (`lib/floor-layout.ts`). A zone without an entry uses the default placement.
 */
export type FloorLayout = { v: 1; zones: Record<string, FloorZoneLayout>; rot?: Record<string, 90> };

/** One day of the week: open from `open` to `close` (HH:MM; close ≤ open = after midnight, equal = round the clock). */
export type DayHours = { open: string; close: string };
/** A date that differs from its weekday: closed, or other hours (BACKEND_TASKS №32). */
export type HoursException = { date: string; closed: boolean; open?: string; close?: string; note?: string };
/** Opening hours by weekday (Monday first, null = closed) and exceptions by date. */
export type OpeningHoursSpec = { week: Array<DayHours | null>; exceptions: HoursException[] };

export type VenueReview = { author: string; rating: number; text: string; relative_time?: string; source?: string; profile_url?: string };

export const venues = pgTable(
  'venues',
  {
    id: text().primaryKey(),
    cityId: text().notNull().references(() => cities.id),
    name: localized('name').notNull(),
    description: localized('description').notNull(),
    cuisine: textList('cuisine'),
    /** Venue format (restaurant, cafe, bar…); '' = not set. */
    venueType: text().notNull().default(''),
    rating: doublePrecision().notNull().default(0),
    reviewCount: integer().notNull().default(0),
    priceLevel: integer().notNull().default(0),
    address: localized('address').notNull(),
    lat: coord('lat'),
    lng: coord('lng'),
    averageCheck: integer().notNull().default(0),
    openNow: boolean().notNull().default(true),
    imageUrl: text().notNull().default(''),
    photoUrls: textList('photo_urls'),
    phone: text().notNull().default(''),
    website: text().notNull().default(''),
    googlePlaceId: text().notNull().default(''),
    reviews: jsonb().$type<VenueReview[]>().notNull().default([]),
    alcoholLicense: boolean().notNull().default(false),
    // Booking rules in minutes, see booking_rules in the Go store. Interval and visit lengths: 0 = the default
    // (0 is not a valid value there). Hold, seating lead and walk-in release: 0 is a real zero.
    sessionStartBeforeMin: integer().notNull().default(0),
    releaseBeforeMin: integer().notNull().default(0),
    bookingIntervalMin: integer().notNull().default(0),
    holdMinutes: integer().notNull().default(0),
    /** Lateness a guest may announce ("I'm coming"); null = the default (30), 0 = no wait beyond the hold. */
    maxLateArrivalMin: integer(),
    visitDurationMin: integer().notNull().default(0),
    maxVisitDurationMin: integer().notNull().default(0),
    allowPreorder: boolean().notNull().default(false),
    /** Bookings for this many guests or more wait for the venue to confirm them (PENDING); null = all confirmed at once. */
    confirmMinGuests: integer(),
    /** The owner paused online booking (BACKEND_TASKS №60). */
    bookingPaused: boolean().notNull().default(false),
    /** Why booking is paused when an admin paused it (BACKEND_TASKS №82); '' = paused by the owner or not paused. */
    bookingPausedReason: text().notNull().default(''),
    /**
     * Taken off the site by an admin (BACKEND_TASKS №78): not in the catalog, on the map or bookable,
     * until the admin puts it back. The owner's cabinet keeps working.
     */
    suspendedAt: ts('suspended_at'),
    suspendReason: text().notNull().default(''),
    /** Minutes a guest called from the waitlist has to come before the call expires; null = 10. */
    waitlistCallMin: integer(),
    // BACKEND_TASKS №39–41: null = the Seatiko default.
    /** Days ahead guests may book (today included); null = 7. */
    bookingHorizonDays: integer(),
    /** Minutes ahead a booking must start at the soonest; null = 15. */
    minNoticeMin: integer(),
    /** Guests in one booking; null = 1 … all the seats of the floor. */
    minPartySize: integer(),
    maxPartySize: integer(),
    /** Minutes a table stays blocked after a booking (clearing, setting); null = 0. */
    turnoverBufferMin: integer(),
    /** A guest cancelling later than this before the booking cancels late; null = 120. */
    freeCancelBeforeMin: integer(),
    /**
     * After this many no-shows in 180 days the venue applies no_show_limit_action (BACKEND_TASKS №41).
     * null = default 3; valid stored range 1–20 (use action off to disable).
     */
    noShowLimit: integer(),
    /**
     * What happens when the guest reaches no_show_limit: off | confirm | block.
     * null = default confirm (bookings wait for the venue).
     */
    noShowLimitAction: text(),
    /** MDL a guest pays online to hold a booking (BACKEND_TASKS №41); 0 = no deposit. Needs an online payment provider. */
    depositAmount: integer().notNull().default(0),
    /** Minutes before the booking the kitchen gets a preorder; null = the default (30), 0 = at the booking time. */
    preorderLeadMin: integer(),
    hoursText: text().notNull().default(''),
    /** Structured hours (BACKEND_TASKS №32); hours_text is built from it. null = only hours_text is known. */
    openingHours: jsonb().$type<OpeningHoursSpec>(),
    /** Bar, kitchen, entrance and table rotation (BACKEND_TASKS №28); null = the default placement. */
    floorLayout: jsonb().$type<FloorLayout>(),
    /** Banquet contacts shown after an event inquiry (BACKEND_TASKS №62); '' = not given. */
    eventPhone: text().notNull().default(''),
    /** Telegram login without '@'. */
    eventTelegram: text().notNull().default(''),
    /** Amenity flags for the map chips (BACKEND_TASKS №71): terrace, parking, wifi, kids… */
    features: textList('features'),
  },
  (t) => [index().on(t.cityId)],
);

/**
 * Guest reviews of a published venue (BACKEND_TASKS №61). Google reviews stay in venues.reviews
 * as imported JSON; Seatiko reviews live here and drive rating / review_count.
 */
export const venueReviews = pgTable(
  'venue_reviews',
  {
    id: text().primaryKey(),
    venueId: text().notNull().references(() => venues.id, { onDelete: 'cascade' }),
    userId: text().notNull(),
    /** The completed visit this review is about; one review per reservation. */
    reservationId: text().notNull(),
    rating: integer().notNull(),
    text: text().notNull().default(''),
    /** ru | en | ro */
    lang: text().notNull(),
    /** published | hidden */
    status: text().notNull().default('published'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    index().on(t.venueId, t.createdAt),
    index().on(t.userId),
    uniqueIndex().on(t.reservationId),
  ],
);

/** "Notify me at launch" for cities that are still coming soon (BACKEND_TASKS №72). */
export const cityLaunchSubscriptions = pgTable(
  'city_launch_subscriptions',
  {
    id: text().primaryKey(),
    cityId: text().notNull().references(() => cities.id, { onDelete: 'cascade' }),
    email: text().notNull(),
    userId: text(),
    /** Opaque token in the unsubscribe link of the confirmation / launch mail. */
    unsubToken: text().notNull().unique(),
    createdAt: ts('created_at').notNull().defaultNow(),
    /** When the launch mail was sent (city became available). */
    notifiedAt: ts('notified_at'),
  },
  (t) => [index().on(t.cityId), index().on(t.email)],
);

export const tables = pgTable(
  'tables',
  {
    id: text().primaryKey(),
    venueId: text().notNull().references(() => venues.id, { onDelete: 'cascade' }),
    number: integer().notNull(),
    seats: integer().notNull(),
    /**
     * FREE | RESERVED | OCCUPIED | CLEANING — live floor state, always recomputed from the facts by
     * TableStateRepository.refresh (active session, cleaning, waitlist hold, nearest booking).
     */
    status: text().notNull().default('FREE'),
    x: doublePrecision().notNull().default(0),
    y: doublePrecision().notNull().default(0),
    zone: text().notNull().default('hall'),
    occupiedSince: ts('occupied_since'),
    reservedFor: ts('reserved_for'),
    reservationId: text(),
    qrToken: text().notNull().default(''),
    /** Staff marked it for cleaning at this time; it becomes free again after CLEANING_MINUTES. */
    cleaningSince: ts('cleaning_since'),
  },
  (t) => [index().on(t.venueId), index().on(t.reservationId)],
);

export const menuItems = pgTable(
  'menu_items',
  {
    id: text().primaryKey(),
    venueId: text().notNull().references(() => venues.id, { onDelete: 'cascade' }),
    category: localized('category').notNull(),
    name: localized('name').notNull(),
    description: localized('description').notNull(),
    ingredients: localized('ingredients'),
    allergens: textList('allergens'),
    price: integer().notNull(),
    weightG: integer().notNull().default(0),
    volumeMl: integer().notNull().default(0),
    imageUrl: text().notNull().default(''),
    containsAlcohol: boolean().notNull().default(false),
    requiresAge18: boolean('requires_age_18').notNull().default(false),
    tags: textList('tags'),
    position: integer().notNull().default(0),
    stopped: boolean().notNull().default(false),
    /** The dish comes back by itself at this time (BACKEND_TASKS №48); null = until resumed by hand. */
    stoppedUntil: ts('stopped_until'),
    /** When and by whom it was stopped (user id and the name at that time). */
    stoppedAt: ts('stopped_at'),
    stoppedBy: text().notNull().default(''),
    stoppedByName: text().notNull().default(''),
    /** Wide photo for the dish card when the photo was uploaded (BACKEND_TASKS №26); image_url is the square one. */
    imageWideUrl: text().notNull().default(''),
    /** Storage keys of the uploaded photo files, removed with the photo. */
    imageKeys: textList('image_keys'),
    /** Bumped on every change: PATCH with If-Match / version fails with 409 on a stale copy (BACKEND_TASKS №47). */
    version: integer().notNull().default(1),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [index().on(t.venueId), index().on(t.stoppedUntil)],
);

export const collections = pgTable('collections', {
  id: text().primaryKey(),
  slug: text().notNull().unique(),
  title: localized('title').notNull(),
  venueIds: textList('venue_ids'),
  position: integer().notNull().default(0),
});

/** Small key/value settings (e.g. demo_menu_version). */
export const appMeta = pgTable('app_meta', {
  key: text().primaryKey(),
  value: text().notNull(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});
