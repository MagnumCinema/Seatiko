import { sql } from 'drizzle-orm';
import { boolean, doublePrecision, index, integer, jsonb, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { type FloorLayout, type OpeningHoursSpec } from './catalog.js';
import { localized, textList, ts, type LocalizedString } from './columns.js';
import { users } from './users.js';

/** Restaurant onboarding application: the owner's venue profile under moderation. */
export const applications = pgTable(
  'applications',
  {
    id: text().primaryKey(),
    ownerUserId: text().notNull().references(() => users.id),
    /** DRAFT | SUBMITTED | UNDER_REVIEW | APPROVED | REJECTED | PUBLISHED */
    status: text().notNull(),
    name: localized('name').notNull(),
    description: localized('description').notNull(),
    address: localized('address').notNull(),
    cuisine: textList('cuisine'),
    /** Venue format (restaurant, cafe, bar…), see venue-roles/domain/role-presets; '' = not chosen yet. */
    venueType: text().notNull().default(''),
    phone: text().notNull().default(''),
    email: text().notNull().default(''),
    website: text().notNull().default(''),
    cityId: text().notNull().default(''),
    lat: doublePrecision().notNull().default(0),
    lng: doublePrecision().notNull().default(0),
    priceLevel: integer().notNull().default(0),
    averageCheck: integer().notNull().default(0),
    photoUrls: textList('photo_urls'),
    hoursText: text().notNull().default(''),
    rejectReason: text().notNull().default(''),
    /** Set when published. */
    venueId: text(),
    // Booking rules chosen during onboarding, copied to the venue on publish.
    bookingIntervalMin: integer().notNull().default(0),
    holdMinutes: integer().notNull().default(0),
    allowPreorder: boolean().notNull().default(false),
    sessionStartBeforeMin: integer().notNull().default(0),
    releaseBeforeMin: integer().notNull().default(0),
    maxLateArrivalMin: integer().notNull().default(0),
    visitDurationMin: integer().notNull().default(0),
    maxVisitDurationMin: integer().notNull().default(0),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
    submittedAt: ts('submitted_at'),
    /**
     * Booking rules set before publication (BACKEND_TASKS №37), named as the venue's columns; publication
     * copies them over the defaults. The older columns above stay as they were.
     */
    bookingRules: jsonb().$type<ApplicationBookingRules>().notNull().default({}),
    /** The last moderation decision (APPROVED or REJECTED), BACKEND_TASKS №19. */
    reviewedAt: ts('reviewed_at'),
    publishedAt: ts('published_at'),
    /** The admin who works the application (BACKEND_TASKS №77); null = nobody yet. Never shown to the owner. */
    assigneeUserId: text(),
    /** The photo shown first (BACKEND_TASKS №25), one of photo_urls; '' = the first photo. */
    coverUrl: text().notNull().default(''),
    /** Structured hours by weekday (BACKEND_TASKS №32), copied to the venue on publication. */
    openingHours: jsonb().$type<OpeningHoursSpec>(),
    /** Banquet contacts (BACKEND_TASKS №62). */
    eventPhone: text().notNull().default(''),
    eventTelegram: text().notNull().default(''),
    /** The floor plan prepared before publication; publication turns it into tables (QR tokens kept). */
    floorTables: jsonb().$type<DraftFloorTable[]>().notNull().default([]),
    floorLayout: jsonb().$type<FloorLayout>(),
  },
  (t) => [index().on(t.ownerUserId), index().on(t.status)],
);

/**
 * Moderators' internal notes on an application or one of its change requests (BACKEND_TASKS №77).
 * Admin only: never returned to the owner.
 */
export const applicationNotes = pgTable(
  'application_notes',
  {
    id: text().primaryKey(),
    applicationId: text().notNull().references(() => applications.id, { onDelete: 'cascade' }),
    /** The change request the note is about; '' = the application itself. */
    changeRequestId: text().notNull().default(''),
    authorUserId: text().notNull(),
    body: text().notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [index().on(t.applicationId, t.createdAt)],
);

/** A table of a not yet published venue: its id and QR token become the real table's on publication. */
export type DraftFloorTable = { id: string; number: number; seats: number; x: number; y: number; zone: string; qrToken: string };

/** A draft's booking rules, by the venue column they become on publication. */
export type ApplicationBookingRules = Partial<{
  bookingIntervalMin: number;
  holdMinutes: number;
  preorderLeadMin: number | null;
  sessionStartBeforeMin: number;
  releaseBeforeMin: number;
  maxLateArrivalMin: number | null;
  confirmMinGuests: number | null;
  waitlistCallMin: number | null;
  bookingHorizonDays: number | null;
  minNoticeMin: number | null;
  minPartySize: number | null;
  maxPartySize: number | null;
  turnoverBufferMin: number | null;
  freeCancelBeforeMin: number | null;
  /** null = default 3; 1–20. */
  noShowLimit: number | null;
  /** null = default confirm; off | confirm | block. */
  noShowLimitAction: string | null;
  depositAmount: number;
  visitDurationMin: number;
  maxVisitDurationMin: number;
  allowPreorder: boolean;
  bookingPaused: boolean;
}>;

/** Append-only journal of an application (moderation, edits, publication). */
export const applicationActivities = pgTable(
  'application_activities',
  {
    id: text().primaryKey(),
    applicationId: text().notNull().references(() => applications.id, { onDelete: 'cascade' }),
    actorUserId: text().notNull().default(''),
    actorRole: text().notNull().default('system'),
    action: text().notNull(),
    changedFields: textList('changed_fields'),
    /**
     * What changed, "was → became" (BACKEND_TASKS №34): profile fields (localized ones as { ru, en, ro },
     * the map point as `location` { lat, lng }), a photo's URL under `photos`. Empty for older entries.
     */
    changes: jsonb().$type<ActivityChange[]>().notNull().default([]),
    /** The change request a PROFILE_CHANGE_* entry belongs to ('' for other actions). */
    changeRequestId: text().notNull().default(''),
    note: text().notNull().default(''),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index().on(t.applicationId, t.createdAt)],
);

export type ApplicationPatch = Partial<{
  name: LocalizedString;
  description: LocalizedString;
  address: LocalizedString;
  cuisine: string[];
  venue_type: string;
  phone: string;
  email: string;
  website: string;
  city_id: string;
  lat: number;
  lng: number;
  price_level: number;
  average_check: number;
  hours_text: string;
  /** Structured hours (BACKEND_TASKS №32); hours_text follows from them. */
  opening_hours: OpeningHoursSpec;
  /** Banquet contacts (BACKEND_TASKS №62). */
  event_phone: string;
  event_telegram: string;
  /** Change requests only (BACKEND_TASKS №49): photos uploaded for the request, added on approval. */
  add_photos: string[];
  /** Change requests only: published photos to take down on approval. */
  remove_photos: string[];
}>;

/**
 * Handing a venue over to another account (BACKEND_TASKS №21): offered by the owner (or an admin),
 * accepted or declined by the recipient. One pending offer per application.
 */
export const ownershipTransfers = pgTable(
  'ownership_transfers',
  {
    id: text().primaryKey(),
    applicationId: text().notNull().references(() => applications.id, { onDelete: 'cascade' }),
    /** The owner at the time of the offer. */
    fromUserId: text().notNull(),
    /** The recipient's account, chosen by email when offering. */
    toUserId: text().notNull(),
    toEmail: text().notNull(),
    /** '' — the previous owner leaves the venue; else the venue role they keep (co_owner, manager…). */
    keepRole: text().notNull().default(''),
    /** PENDING | ACCEPTED | DECLINED | CANCELLED */
    status: text().notNull(),
    /** The owner or the admin who made the offer. */
    createdBy: text().notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
    decidedAt: ts('decided_at'),
  },
  (t) => [
    index().on(t.toUserId, t.status),
    uniqueIndex('ownership_transfers_one_pending').on(t.applicationId).where(sql`${t.status} = 'PENDING'`),
  ],
);

/** Changes to a published venue profile, applied after admin approval. */
export const profileChangeRequests = pgTable(
  'profile_change_requests',
  {
    id: text().primaryKey(),
    applicationId: text().notNull().references(() => applications.id, { onDelete: 'cascade' }),
    ownerUserId: text().notNull(),
    /** PENDING | APPROVED | REJECTED | WITHDRAWN (by the owner, BACKEND_TASKS №19) */
    status: text().notNull(),
    patch: jsonb().$type<ApplicationPatch>().notNull(),
    note: text().notNull().default(''),
    createdAt: ts('created_at').notNull().defaultNow(),
    /** When and by whom it was approved, rejected or withdrawn. */
    reviewedAt: ts('reviewed_at'),
    reviewedBy: text().notNull().default(''),
    /** The admin who works the request (BACKEND_TASKS №77); null = nobody yet. */
    assigneeUserId: text(),
  },
  (t) => [index().on(t.status)],
);

/**
 * Roles of a venue team (waiter, cook, barista, custom ones…). `venueId` is the
 * application id until publication, like staff_members. Staff and shifts refer to
 * a role by its `key`. `permissions` are what members with this role may do at the venue
 * (BACKEND_TASKS №20); VenueAccessService enforces them.
 */
export const venueRoles = pgTable(
  'venue_roles',
  {
    id: text().primaryKey(),
    venueId: text().notNull(),
    /** Stable per venue: a preset key (waiter, cook, barista…) or custom-<id>. */
    key: text().notNull(),
    /** Owner's own name; '' shows the translated preset name. */
    name: text().notNull().default(''),
    color: text().notNull().default(''),
    inSchedule: boolean().notNull().default(true),
    position: integer().notNull().default(0),
    /** Preset roles can be renamed or recoloured but not deleted. */
    isSystem: boolean().notNull().default(false),
    permissions: textList('permissions'),
    /** At least this many people of the role at these days / hours (BACKEND_TASKS №31). */
    minStaffing: jsonb().$type<StaffingRule[]>().notNull().default([]),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex().on(t.venueId, t.key)],
);

/** "On these weekdays (1 = Monday … 7 = Sunday), between from and to (all day without them), at least min people." */
export type StaffingRule = { id?: string; days: number[]; from?: string; to?: string; min: number };

/** Venue team: invited or active members, each with a venue role key. */
export const staffMembers = pgTable(
  'staff_members',
  {
    id: text().primaryKey(),
    venueId: text().notNull(),
    userId: text().notNull().default(''),
    name: text().notNull().default(''),
    email: text().notNull(),
    /** Key of a venue_roles row (waiter, cook, barista, custom-…). */
    role: text().notNull().default('waiter'),
    /** INVITED | PENDING_APPROVAL (asked to join by the shift QR) | ACTIVE | REVOKED */
    status: text().notNull(),
    /**
     * Denormalised from an open staff_clock_events row (BACKEND_TASKS №44). Owners no longer toggle
     * this by hand; clock-in / clock-out and the auto-close job keep it in sync.
     */
    onShift: boolean().notNull().default(false),
    /** When the open clock session started; null when not on shift. */
    onShiftSince: ts('on_shift_since'),
    /** The person's work phone for the team list (BACKEND_TASKS №44). */
    phone: text().notNull().default(''),
    createdAt: ts('created_at').notNull().defaultNow(),
    // Invitation by link (BACKEND_TASKS №15): only the SHA-256 of the token is kept.
    inviteTokenHash: text().notNull().default(''),
    invitedAt: ts('invited_at'),
    inviteExpiresAt: ts('invite_expires_at'),
    invitedBy: text().notNull().default(''),
    acceptedAt: ts('accepted_at'),
  },
  // One membership per e-mail in a venue (BACKEND_TASKS №44).
  (t) => [
    index().on(t.venueId),
    index().on(t.userId),
    uniqueIndex('staff_members_venue_email_idx').on(t.venueId, sql`lower(${t.email})`),
    uniqueIndex('staff_members_invite_token_idx').on(t.inviteTokenHash).where(sql`${t.inviteTokenHash} <> ''`),
  ],
);

/**
 * One clock session per row: staff clock-in / clock-out against a planned work_shifts row
 * (BACKEND_TASKS №44). An open session has clocked_out_at null; on_shift on staff_members mirrors it.
 */
export const staffClockEvents = pgTable(
  'staff_clock_events',
  {
    id: text().primaryKey(),
    venueId: text().notNull(),
    staffId: text().notNull(),
    /** Planned shift this session was opened against. */
    shiftId: text().notNull(),
    clockedInAt: ts('clocked_in_at').notNull(),
    clockedOutAt: ts('clocked_out_at'),
    /** Clocked in after the planned start. */
    late: boolean().notNull().default(false),
    /** Clocked out before the planned end (false when auto-closed after the end). */
    earlyLeave: boolean().notNull().default(false),
    /** System closed a forgotten clock-out after grace; clocked_out_at is the planned end. */
    autoClosed: boolean().notNull().default(false),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('staff_clock_events_venue_id_index').on(t.venueId),
    index('staff_clock_events_staff_id_index').on(t.staffId),
    index('staff_clock_events_shift_id_index').on(t.shiftId),
    // At most one open session per member.
    uniqueIndex('staff_clock_events_open_staff_idx').on(t.staffId).where(sql`${t.clockedOutAt} is null`),
  ],
);

/** Scheduled work shifts: venue-local date (YYYY-MM-DD) and HH:MM times. */
export const workShifts = pgTable(
  'work_shifts',
  {
    id: text().primaryKey(),
    venueId: text().notNull(),
    staffId: text().notNull(),
    staffName: text().notNull().default(''),
    role: text().notNull(),
    date: text().notNull(),
    startTime: text().notNull(),
    endTime: text().notNull(),
    /** PENDING | CONFIRMED | DECLINED | SWAP_REQUESTED */
    status: text().notNull(),
    note: text().notNull().default(''),
    reason: text().notNull().default(''),
    /** PENDING or CONFIRMED before the person declined or asked for a swap, so they can take it back. */
    statusBeforeRequest: text().notNull().default(''),
    /** Actual HH:MM the person worked, set by a manager for payroll; clock sessions live in staff_clock_events (№44). */
    workedStart: text(),
    workedEnd: text(),
    workedAt: ts('worked_at'),
    workedBy: text().notNull().default(''),
    /** The series (shift_patterns) the shift was made by; null = a single shift (BACKEND_TASKS №32). */
    patternId: text(),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [index().on(t.venueId, t.date), index().on(t.staffId), index().on(t.patternId)],
);

/** A person of a series and their place in it: the day of the cycle their turn starts on (2/2: 0 or 2). */
export type PatternMember = { staffId: string; phase: number };

/**
 * A shift series (BACKEND_TASKS №32): "2/2", "3/3" or any on/off cycle from `startDate`, or chosen
 * weekdays, for some people, with the same hours, generated as ordinary work_shifts up to `endDate`.
 */
export const shiftPatterns = pgTable(
  'shift_patterns',
  {
    id: text().primaryKey(),
    venueId: text().notNull(),
    /** cycle | weekdays */
    kind: text().notNull(),
    /** cycle: days on, then days off. */
    onDays: integer().notNull().default(0),
    offDays: integer().notNull().default(0),
    /** weekdays: 1 = Monday … 7 = Sunday. */
    weekdays: integer().array().notNull().default([]),
    /** The first day of the cycle (YYYY-MM-DD, venue-local). */
    startDate: text().notNull(),
    /** The last day shifts are made for. */
    endDate: text().notNull(),
    startTime: text().notNull(),
    endTime: text().notNull(),
    members: jsonb().$type<PatternMember[]>().notNull().default([]),
    note: text().notNull().default(''),
    createdBy: text().notNull().default(''),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [index().on(t.venueId)],
);

/** One change of a field in the venue journal ("было → стало"); values as the API shows them. */
export type ActivityChange = { field: string; before: unknown; after: unknown };

/**
 * Venue journal (BACKEND_TASKS №33): who did what to the venue's bookings, floor, menu, team, shifts,
 * rules and QR codes. Append-only. `venue_id` is the venue (or its application before publication,
 * as for staff_members); the target label keeps the entry readable after the object is gone.
 */
export const venueActivities = pgTable(
  'venue_activities',
  {
    id: text().primaryKey(),
    venueId: text().notNull(),
    actorUserId: text().notNull().default(''),
    /** owner | staff | admin | guest | system */
    actorRole: text().notNull().default('system'),
    /** The actor's name when it happened. */
    actorName: text().notNull().default(''),
    /** Stable code: RESERVATION_CANCELLED, MENU_ITEM_STOPPED, SHIFT_UPDATED… */
    action: text().notNull(),
    /** reservation | table | menu_item | staff | role | shift | rules | qr */
    targetType: text().notNull(),
    targetId: text().notNull().default(''),
    targetLabel: text().notNull().default(''),
    changes: jsonb().$type<ActivityChange[]>().notNull().default([]),
    note: text().notNull().default(''),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index().on(t.venueId, t.createdAt), index().on(t.actorUserId)],
);
