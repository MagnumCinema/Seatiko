import { sql } from 'drizzle-orm';
import { boolean, index, integer, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import { tables, venues } from './catalog.js';
import { localized, ts, tstzrange } from './columns.js';
import { users } from './users.js';

export const reservations = pgTable(
  'reservations',
  {
    id: text().primaryKey(),
    userId: text().notNull().references(() => users.id),
    venueId: text().notNull().references(() => venues.id, { onDelete: 'cascade' }),
    /** Primary table; all tables are in reservation_tables. */
    tableId: text().notNull(),
    guests: integer().notNull(),
    reservedFor: ts('reserved_for').notNull(),
    durationMin: integer().notNull().default(0),
    /** PENDING (waits for the venue) | CONFIRMED | CHECKED_IN | CANCELLED | NO_SHOW */
    status: text().notNull(),
    /**
     * Why a PENDING booking waits for the venue (BACKEND_TASKS №41): '' | large_party | frequent_no_shows.
     * Cleared when the booking leaves PENDING.
     */
    pendingReason: text().notNull().default(''),
    /** Who cancelled: '' | guest | venue | system | support (Seatiko support from the admin console, BACKEND_TASKS №83). */
    cancelledBy: text().notNull().default(''),
    /** The venue's reason, shown to the guest. */
    cancelReason: text().notNull().default(''),
    /** The guest cancelled later than the venue's free_cancel_before_min (BACKEND_TASKS №41). */
    cancelledLate: boolean().notNull().default(false),
    /** The status a guest's cancellation replaced, so "Undo" can bring it back for UNDO_CANCEL_SECONDS (BACKEND_TASKS №63). */
    statusBeforeCancel: text().notNull().default(''),
    source: text().notNull().default('WEB'),
    notes: text().notNull().default(''),
    arrivalConfirmedAt: ts('arrival_confirmed_at'),
    expectedArrival: ts('expected_arrival'),
    /** When the guest actually sat down (QR check-in or seated by staff), BACKEND_TASKS №29 — unlike "I'm coming". */
    seatedAt: ts('seated_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [index().on(t.userId), index().on(t.venueId, t.reservedFor)],
);

/**
 * Tables a reservation holds and the time it blocks them ([reserved_for, arrival + duration)).
 * An EXCLUDE constraint (migration 0001) forbids two active reservations overlapping on a table.
 */
export const reservationTables = pgTable(
  'reservation_tables',
  {
    reservationId: text().notNull().references(() => reservations.id, { onDelete: 'cascade' }),
    tableId: text().notNull().references(() => tables.id, { onDelete: 'cascade' }),
    position: integer().notNull().default(0),
    blocks: tstzrange('blocks').notNull(),
    /** CONFIRMED or CHECKED_IN; cancelled / no-show rows stop blocking. */
    active: boolean().notNull().default(true),
  },
  (t) => [primaryKey({ columns: [t.reservationId, t.tableId] }), index().on(t.tableId)],
);

export const tableWatches = pgTable('table_watches', {
  id: text().primaryKey(),
  userId: text().notNull(),
  venueId: text().notNull(),
  tableId: text().notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
  expiresAt: ts('expires_at').notNull(),
});

export const waitlistEntries = pgTable(
  'waitlist_entries',
  {
    id: text().primaryKey(),
    venueId: text().notNull().references(() => venues.id, { onDelete: 'cascade' }),
    userId: text().notNull().default(''),
    guestName: text().notNull().default(''),
    phone: text().notNull().default(''),
    guests: integer().notNull(),
    zone: text().notNull().default('hall'),
    note: text().notNull().default(''),
    /** WAITING | READY | SEATED | LEFT | EXPIRED */
    status: text().notNull(),
    source: text().notNull().default('APP'),
    tableId: text().notNull().default(''),
    quotedWait: integer().notNull().default(0),
    createdAt: ts('created_at').notNull().defaultNow(),
    notifiedAt: ts('notified_at'),
    seatedAt: ts('seated_at'),
    closedAt: ts('closed_at'),
    /** Who closed it (LEFT / EXPIRED): guest | staff | system — staff may undo their own and the system's (BACKEND_TASKS №56). */
    closedBy: text().notNull().default(''),
    /** WAITING or READY before it was closed, for "Undo". */
    statusBeforeClose: text().notNull().default(''),
    /** How the called guest was told: '' | app | sms | app,sms (BACKEND_TASKS №56). */
    notifiedVia: text().notNull().default(''),
    /** Language of the SMS to a guest at the door (ru | ro | en); '' = the account's or Russian. */
    locale: text().notNull().default(''),
    /** Hosts were told a free table fits this waiting party (once, BACKEND_TASKS №55). */
    seatAlertedAt: ts('seat_alerted_at'),
    /** Any change, for `updated_since` (BACKEND_TASKS №55). */
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [index().on(t.venueId, t.status)],
);

export const eventInquiries = pgTable(
  'event_inquiries',
  {
    id: text().primaryKey(),
    userId: text().notNull(),
    venueId: text().notNull(),
    eventType: text().notNull(),
    guestCount: integer().notNull(),
    preferredDate: ts('preferred_date').notNull(),
    contactMethod: text().notNull(),
    contactPhone: text().notNull().default(''),
    contactName: text().notNull().default(''),
    notes: text().notNull().default(''),
    /** PENDING | CONTACTED | CONFIRMED */
    status: text().notNull().default('PENDING'),
    /** How long the event lasts (60–600 min); null when the guest did not say (BACKEND_TASKS №64). */
    durationMin: integer(),
    adminPhone: text().notNull().default(''),
    adminTelegram: text().notNull().default(''),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [index().on(t.userId), index().on(t.venueId)],
);

export const sessions = pgTable(
  'sessions',
  {
    id: text().primaryKey(),
    userId: text().notNull(),
    venueId: text().notNull(),
    tableId: text().notNull(),
    reservationId: text(),
    /** ACTIVE | CLOSED */
    status: text().notNull(),
    startedAt: ts('started_at').notNull().defaultNow(),
    closedAt: ts('closed_at'),
    /** A walk-in must free the table by then: the next booking's time (or announced arrival) − release_before_min (BACKEND_TASKS №43). */
    releaseBy: ts('release_by'),
    /** Staff were told to free the table (once, at release_by). */
    releaseAlertedAt: ts('release_alerted_at'),
  },
  (t) => [index().on(t.userId), index().on(t.venueId, t.status), index().on(t.tableId, t.status), index().on(t.reservationId)],
);

export const orders = pgTable(
  'orders',
  {
    id: text().primaryKey(),
    sessionId: text().notNull().default(''),
    userId: text().notNull(),
    venueId: text().notNull(),
    preorder: boolean().notNull().default(false),
    reservationId: text().notNull().default(''),
    kitchenAt: ts('kitchen_at'),
    adultItemsRemovedAt: ts('adult_items_removed_at'),
    /** DRAFT | SUBMITTED | PREPARING | READY | SERVED | PAID | CANCELLED */
    status: text().notNull(),
    total: integer().notNull().default(0),
    checkNumber: text().notNull().default(''),
    paymentMethod: text().notNull().default(''),
    paidAt: ts('paid_at'),
    /** The staff account that served or closed it, for pay on personal sales (BACKEND_TASKS №74). */
    servedBy: text().notNull().default(''),
    // When each stage began (BACKEND_TASKS №52); who moved it is in the venue journal.
    preparingAt: ts('preparing_at'),
    readyAt: ts('ready_at'),
    servedAt: ts('served_at'),
    cancelledAt: ts('cancelled_at'),
    /** The venue's reason the guest reads when staff cancel an order. */
    cancelReason: text().notNull().default(''),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [index().on(t.userId), index().on(t.venueId), index().on(t.reservationId).where(sql`${t.preorder}`)],
);

export const orderItems = pgTable(
  'order_items',
  {
    orderId: text().notNull().references(() => orders.id, { onDelete: 'cascade' }),
    position: integer().notNull(),
    menuItemId: text().notNull(),
    name: localized('name').notNull(),
    qty: integer().notNull(),
    /** Per unit at the moment of ordering. */
    price: integer().notNull(),
    requiresAge18: boolean('requires_age_18').notNull().default(false),
    containsAlcohol: boolean().notNull().default(false),
    /** '' | PENDING_AGE_CHECK | CONFIRMED */
    ageCheck: text().notNull().default(''),
  },
  (t) => [primaryKey({ columns: [t.orderId, t.position] })],
);

export const waiterCalls = pgTable(
  'waiter_calls',
  {
    id: text().primaryKey(),
    sessionId: text().notNull(),
    venueId: text().notNull(),
    tableId: text().notNull(),
    reason: text().notNull(),
    /** PENDING | ACCEPTED | DONE */
    status: text().notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
    // Who goes to the table and how long the guest waited (BACKEND_TASKS №52).
    acceptedAt: ts('accepted_at'),
    acceptedBy: text().notNull().default(''),
    doneAt: ts('done_at'),
    doneBy: text().notNull().default(''),
    /** Any change, for `updated_since` (BACKEND_TASKS №55). */
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [index().on(t.venueId, t.status)],
);

