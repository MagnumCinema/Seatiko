// What a support request may contain (TWENTY_PLAN T4).
import { z } from 'zod';

export const SUPPORT_TOPICS = ['BOOKING', 'COMPLAINT', 'VENUE', 'ACCOUNT', 'OTHER'] as const;
export const SUPPORT_STATUSES = ['NEW', 'IN_PROGRESS', 'RESOLVED'] as const;
export const MAX_SUPPORT_MESSAGE = 4000;

const text = (max: number) => z.string().trim().max(max);

/** A signed-in person: their account gives the e-mail. */
export const supportBody = z.object({
  topic: z.enum(SUPPORT_TOPICS, 'invalid_topic'),
  message: text(MAX_SUPPORT_MESSAGE).min(10, 'message_too_short'),
  venue_id: text(200).optional(),
  reservation_id: text(200).optional(),
  page_url: text(500).optional(),
  locale: z.enum(['ru', 'en', 'ro']).optional(),
});

/** A visitor who is not signed in leaves an e-mail to answer to. */
export const publicSupportBody = supportBody.omit({ reservation_id: true }).extend({
  email: z.email('invalid_email').max(320),
  name: text(120).optional(),
});

export type SupportInput = z.infer<typeof supportBody> & { email?: string; name?: string };
