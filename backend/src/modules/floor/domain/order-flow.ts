// How an order and a waiter call move on the staff panel (BACKEND_TASKS №52): forward only, each stage
// stamped, cancellation only before the food is on the table and with a reason the guest reads.
import { badRequest } from '../../../core/errors/domain-error.js';

/** The way of an order at the venue; a step may be skipped (a drink goes straight to SERVED), never undone. */
export const ORDER_FLOW = ['SUBMITTED', 'PREPARING', 'READY', 'SERVED', 'PAID'] as const;
export const CANCELLABLE = ['SUBMITTED', 'PREPARING', 'READY'];
export const OPEN_ORDER_STATUSES = ['SUBMITTED', 'PREPARING', 'READY', 'SERVED'];
export const CLOSED_ORDER_STATUSES = ['PAID', 'CANCELLED'];
export const OPEN_CALL_STATUSES = ['PENDING', 'ACCEPTED'];

export type TransitionProblem = 'invalid_transition' | 'reason_required';

/** Why staff may not move an order from → to, or undefined when they may. */
export function transitionProblem(from: string, to: string, reason = ''): TransitionProblem | undefined {
  if (to === 'CANCELLED') {
    if (!CANCELLABLE.includes(from)) return 'invalid_transition';
    return reason.trim() ? undefined : 'reason_required';
  }
  const a = ORDER_FLOW.indexOf(from as (typeof ORDER_FLOW)[number]);
  const b = ORDER_FLOW.indexOf(to as (typeof ORDER_FLOW)[number]);
  return a >= 0 && b > a ? undefined : 'invalid_transition';
}

/** The column stamped when an order reaches a status (PAID has paid_at of its own). */
export const STAGE_FIELD: Record<string, 'preparingAt' | 'readyAt' | 'servedAt' | 'cancelledAt' | undefined> = {
  PREPARING: 'preparingAt',
  READY: 'readyAt',
  SERVED: 'servedAt',
  CANCELLED: 'cancelledAt',
};

export type OrderFilter = { statuses?: string[] };
export type CallFilter = { statuses?: string[] };

/** ?status of GET /staff/orders: open (not paid or cancelled yet), closed, or all (default). */
export function orderFilter(status?: string): OrderFilter {
  const s = status?.trim().toLowerCase() || 'all';
  if (s === 'all') return {};
  if (s === 'open') return { statuses: OPEN_ORDER_STATUSES };
  if (s === 'closed') return { statuses: CLOSED_ORDER_STATUSES };
  throw badRequest('invalid_status_filter');
}

/** ?status of GET /staff/waiter-calls: open (waiting or on the way), done, or all (default). */
export function callFilter(status?: string): CallFilter {
  const s = status?.trim().toLowerCase() || 'all';
  if (s === 'all') return {};
  if (s === 'open') return { statuses: OPEN_CALL_STATUSES };
  if (s === 'done') return { statuses: ['DONE'] };
  throw badRequest('invalid_status_filter');
}
