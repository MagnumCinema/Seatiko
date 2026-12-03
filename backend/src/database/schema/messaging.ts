import { index, jsonb, pgTable, text } from 'drizzle-orm/pg-core';
import { ts } from './columns.js';

/**
 * Every message the platform sends to a person: email now, SMS and web push later
 * (integrations/messaging). In development nothing leaves the server: the message is
 * only written here and admins read it at GET /api/v1/admin/outbox.
 */
export const outboundMessages = pgTable(
  'outbound_messages',
  {
    id: text().primaryKey(),
    /** email | sms | push */
    channel: text().notNull(),
    /** What the message is, e.g. password_reset, email_verification, staff_invite. */
    kind: text().notNull(),
    /** Email address, phone number or push subscription id. */
    recipient: text().notNull(),
    /** The account it was sent to, when there is one. */
    userId: text(),
    subject: text().notNull().default(''),
    /**
     * Plain-text body. Messages marked sensitive (one-time links) are stored as '' in
     * production, so a database reader cannot use them.
     */
    body: text().notNull().default(''),
    /** outbox (development: stored only) | smtp | … */
    transport: text().notNull(),
    /** LOGGED (stored, not delivered) | SENT | FAILED */
    status: text().notNull(),
    error: text().notNull().default(''),
    createdAt: ts('created_at').notNull().defaultNow(),
    sentAt: ts('sent_at'),
  },
  (t) => [index().on(t.createdAt), index().on(t.recipient), index().on(t.userId)],
);

/**
 * Append-only journal of what admins and the system did to the platform itself (roles,
 * blocks, moderation, CRM sync…), unlike venue_activities which is per venue. Written in
 * the same transaction as the action (modules/platform-audit).
 */
export const platformAudit = pgTable(
  'platform_audit',
  {
    id: text().primaryKey(),
    /** The user who did it; null = the system (jobs, start-up). */
    actorUserId: text(),
    /** Platform role of the actor at that moment (admin, restaurant…; system). */
    actorRole: text().notNull(),
    /** Dotted verb: user.role_changed, user.blocked, venue.unpublished… */
    action: text().notNull(),
    /** user | venue | application | change_request | crm… */
    targetType: text().notNull(),
    targetId: text().notNull().default(''),
    /** The changed fields before and after (only those that changed). */
    before: jsonb().$type<Record<string, unknown>>(),
    after: jsonb().$type<Record<string, unknown>>(),
    /** Reason or comment typed by the actor. */
    note: text().notNull().default(''),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index().on(t.createdAt), index().on(t.targetType, t.targetId), index().on(t.actorUserId)],
);
