import { index, integer, pgTable, text } from 'drizzle-orm/pg-core';
import { ts } from './columns.js';
import { users } from './users.js';

/**
 * Browser push subscriptions of signed-in people (BACKEND_TASKS №55): staff on shift get a new
 * waiter call, an order ready or a free table for the queue even with the panel closed; owners get
 * declined shifts and swap requests. One row per browser endpoint.
 */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: text().primaryKey(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The push service URL of the browser; unique, a browser re-subscribing moves it to its current user. */
    endpoint: text().notNull().unique(),
    /** Keys of the subscription (base64url), to encrypt messages for this browser. */
    p256dh: text().notNull(),
    auth: text().notNull(),
    userAgent: text().notNull().default(''),
    createdAt: ts('created_at').notNull().defaultNow(),
    lastSentAt: ts('last_sent_at'),
    /** Failed deliveries in a row; the push service saying "gone" removes the row. */
    failures: integer().notNull().default(0),
  },
  (t) => [index().on(t.userId)],
);
