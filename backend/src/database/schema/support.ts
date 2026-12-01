import { index, pgTable, text } from 'drizzle-orm/pg-core';
import { ts } from './columns.js';

/**
 * Requests to Seatiko support (TWENTY_PLAN T4): a guest's complaint or booking question, a venue's
 * question, sent from the site's form instead of an e-mail. The team works them in the CRM, where the
 * status is set; the person sees it under "Мои обращения".
 */
export const supportRequests = pgTable(
  'support_requests',
  {
    id: text().primaryKey(),
    /** The account that wrote; null for a visitor who is not signed in. */
    userId: text(),
    email: text().notNull(),
    name: text().notNull().default(''),
    /** BOOKING | COMPLAINT | VENUE | ACCOUNT | OTHER */
    topic: text().notNull(),
    message: text().notNull(),
    /** The venue (or its application) the request is about. */
    venueId: text(),
    reservationId: text(),
    /** The page the form was opened from. */
    pageUrl: text().notNull().default(''),
    locale: text().notNull().default('ru'),
    /** NEW | IN_PROGRESS | RESOLVED — set by the team in the CRM. */
    status: text().notNull().default('NEW'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
    resolvedAt: ts('resolved_at'),
  },
  (t) => [index().on(t.userId), index().on(t.status)],
);
