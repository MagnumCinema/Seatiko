// The cabinet's booking list (BACKEND_TASKS №23, №29): filters, paging and what of the guest it shows.
import { badRequest } from '../../../core/errors/domain-error.js';
import { venueLocalTime } from '../../../core/time/time.js';

/** A booking without its own length lasts as long as the venue's visit, else 90 min. */
export const DEFAULT_VISIT_MIN = 90;

/** The guest's phone stays visible to the venue this long after the visit (GDPR, BACKEND_TASKS №17). */
export const PHONE_VISIBLE_DAYS = 30;

export const MAX_PAGE = 500;

export type ReservationListInput = {
  venueId?: string;
  /** The first venue day's start. */
  from?: Date;
  /** The start of the day after the last one. */
  to?: Date;
  statuses?: string[];
  updatedSince?: Date;
  cursor?: { at: string; id: string };
  limit?: number;
};

const STATUSES = ['PENDING', 'CONFIRMED', 'CHECKED_IN', 'CANCELLED', 'NO_SHOW'];

/**
 * The phone of the guest for the venue: none for a deleted account, and none once the visit
 * ended more than PHONE_VISIBLE_DAYS ago.
 */
export function guestPhone(guest: { phone: string; deletedAt: string | null } | null | undefined, visitEndsAt: number, now: number): string {
  if (!guest || guest.deletedAt || !guest.phone.trim()) return '';
  if (now > visitEndsAt + PHONE_VISIBLE_DAYS * 86_400_000) return '';
  return guest.phone.trim();
}

export const encodeReservationCursor = (at: string, id: string) => Buffer.from(`${at}|${id}`).toString('base64url');

export function decodeReservationCursor(raw: string): { at: string; id: string } {
  const [at, id] = Buffer.from(raw, 'base64url').toString().split('|');
  if (!at || !id || Number.isNaN(Date.parse(at))) throw badRequest('invalid_cursor');
  return { at, id };
}

/** A venue-local day ("YYYY-MM-DD") as the instant it starts, `days` later; 400 invalid_date. */
export function venueDayStart(raw: string, days = 0): Date {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(raw);
  if (!m) throw badRequest('invalid_date');
  return venueLocalTime(Number(m[1]), Number(m[2]), Number(m[3]) + days, 0);
}

/** Query parameters of GET /restaurant/reservations; without `limit` every matching booking comes at once. */
export function parseReservationQuery(q: Record<string, string | undefined>): ReservationListInput {
  const limit = q.limit === undefined || q.limit === '' ? undefined : Number(q.limit);
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE)) throw badRequest('invalid_limit');
  const statuses = q.status
    ?.split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  if (statuses?.some((s) => !STATUSES.includes(s))) throw badRequest('invalid_status');
  const updatedSince = q.updated_since ? new Date(q.updated_since) : undefined;
  if (updatedSince && Number.isNaN(updatedSince.getTime())) throw badRequest('invalid_date');
  const from = q.from ? venueDayStart(q.from) : undefined;
  const to = q.to ? venueDayStart(q.to, 1) : undefined;
  if (from && to && to <= from) throw badRequest('invalid_date');
  return {
    venueId: q.venue_id || undefined,
    from,
    to,
    statuses: statuses?.length ? statuses : undefined,
    updatedSince,
    cursor: q.cursor ? decodeReservationCursor(q.cursor) : undefined,
    limit,
  };
}
