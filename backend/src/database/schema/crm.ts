import { pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import { ts } from './columns.js';

/**
 * Which Twenty CRM record mirrors which Seatiko row, and a fingerprint of what was sent last:
 * the sync pushes only rows whose projection changed, in batches, without listing the CRM.
 */
export const crmLinks = pgTable(
  'crm_links',
  {
    /** person | company | reservation | staffShift | eventRequest */
    kind: text().notNull(),
    seatikoId: text().notNull(),
    twentyId: text().notNull(),
    /** Hash of the last payload Twenty accepted; '' forces the next push. */
    hash: text().notNull().default(''),
    syncedAt: ts('synced_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.kind, t.seatikoId] })],
);
