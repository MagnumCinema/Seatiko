// How an order moves on the floor (BACKEND_TASKS №52): forward only, cancelled before it is served.
import { badRequest } from '../../../core/errors/domain-error.js';

export const ORDER_STATUSES = ['DRAFT', 'SUBMITTED', 'PREPARING', 'READY', 'SERVED', 'PAID', 'CANCELLED'] as const;
/** The order of service; staff move an order forward along it (skipping a step is allowed, going back is not). */
export const ORDER_FLOW = ['SUBMITTED', 'PREPARING', 'READY', 'SERVED', 'PAID'] as const;
/** Statuses from which staff may still cancel: nothing has reached the table yet. */
export const CANCELLABLE = ['SUBMITTED', 'PREPARING', 'READY'] as const;
/** Orders the floor still works on. */
export const OPEN_ORDER_STATUSES = ['SUBMITTED', 'PREPARING', 'READY', 'SERVED'] as const;
export const CLOSED_ORDER_STATUSES = ['PAID', 'CANCELLED'] as const;

export const isOrderStatus = (s: string): s is (typeof ORDER_STATUSES)[number] => (ORDER_STATUSES as readonly string[]).includes(s);

/**
 * `ok` — a step forward (or a cancellation before serving); `same` — nothing to do (a second tap);
 * `invalid` — back, out of a closed order, or out of a draft.
 */
export function orderTransition(from: string, to: string): 'ok' | 'same' | 'invalid' {
  if (from === to) return 'same';
  if (to === 'CANCELLED') return (CANCELLABLE as readonly string[]).includes(from) ? 'ok' : 'invalid';
  const a = (ORDER_FLOW as readonly string[]).indexOf(from);
  const b = (ORDER_FLOW as readonly string[]).indexOf(to);
  return a >= 0 && b > a ? 'ok' : 'invalid';
}

export type StageTimes = { preparingAt: string | null; readyAt: string | null; servedAt: string | null; cancelledAt: string | null };

/**
 * When each stage began, after moving to `to` at `now`: the stage reached gets its time once;
 * paying an order nobody marked served counts as serving it then.
 */
export function stageTimes(current: StageTimes, to: string, now: string): Partial<StageTimes> {
  const patch: Partial<StageTimes> = {};
  if (to === 'PREPARING' && !current.preparingAt) patch.preparingAt = now;
  if (to === 'READY' && !current.readyAt) patch.readyAt = now;
  if ((to === 'SERVED' || to === 'PAID') && !current.servedAt) patch.servedAt = now;
  if (to === 'CANCELLED' && !current.cancelledAt) patch.cancelledAt = now;
  return patch;
}

/** ?status= of the staff lists: open, closed (`done` for calls), or everything; 400 invalid_status otherwise. */
export type ListStatus = 'open' | 'closed' | 'all';

export function parseListStatus(raw: string | undefined): ListStatus | undefined {
  const s = (raw ?? '').trim().toLowerCase();
  if (!s) return undefined;
  if (s === 'open' || s === 'all') return s;
  if (s === 'closed' || s === 'done') return 'closed';
  throw badRequest('invalid_status');
}

/** What a staff list returns: open items, items closed within [closedFrom, closedTo), changed since. */
export type FloorListFilter = {
  open: boolean;
  closed: boolean;
  /** Start of the venue day for closed items (and the end limit of open preorders); none = any time. */
  dayStart?: Date;
  dayEnd?: Date;
  updatedSince?: Date;
};

/**
 * The staff lists' query (BACKEND_TASKS №52): `status=open` — everything still open; `status=closed`
 * (or `done`) — closed ones, on `day` only when given; no status with a `day` — open ones and those
 * closed that day (what the panel shows); neither — everything, as before.
 */
export function floorListFilter(status: ListStatus | undefined, day: { start: Date; end: Date } | undefined, updatedSince?: Date): FloorListFilter {
  const open = status !== 'closed';
  const closed = status !== 'open';
  return { open, closed, ...(day ? { dayStart: day.start, dayEnd: day.end } : {}), ...(updatedSince ? { updatedSince } : {}) };
}

const DAY = /^(\d{4})-(\d\d)-(\d\d)$/;

/** Query of GET /staff/orders and /staff/waiter-calls: `status`, `day` (venue day, YYYY-MM-DD), `updated_since`. */
export function parseFloorQuery(
  q: { status?: string; day?: string; updated_since?: string },
  dayStart: (year: number, month: number, day: number) => Date,
): FloorListFilter {
  const status = parseListStatus(q.status);
  let day: { start: Date; end: Date } | undefined;
  if (q.day) {
    const m = DAY.exec(q.day.trim());
    if (!m) throw badRequest('invalid_date');
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) throw badRequest('invalid_date');
    day = { start: dayStart(y, mo, d), end: dayStart(y, mo, d + 1) };
  }
  const since = q.updated_since ? new Date(q.updated_since) : undefined;
  if (since && Number.isNaN(since.getTime())) throw badRequest('invalid_date');
  if (status === 'all' && !day) return { open: true, closed: true, ...(since ? { updatedSince: since } : {}) };
  return floorListFilter(status === 'all' ? undefined : status, day, since);
}
