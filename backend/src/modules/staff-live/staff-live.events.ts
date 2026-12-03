// Domain events the staff panel reacts to with a push to the people on shift (BACKEND_TASKS №55).
// Services emit them after their transaction commits; StaffPushListener decides who is told.

/** A guest called a waiter. */
export const WAITER_CALLED = 'staff.waiter_called';
export type WaiterCalledEvent = { venueId: string; callId: string; tableId: string; reason: string };

/** The kitchen marked an order ready: the floor takes it to the table. */
export const ORDER_READY = 'staff.order_ready';
export type OrderReadyEvent = { venueId: string; orderId: string; actorId: string };

/** A person declined a shift, asked for a swap, or took that back: the people who plan shifts are told. */
export const SHIFT_REQUEST = 'staff.shift_request';
export type ShiftRequestEvent = {
  venueId: string;
  shiftId: string;
  staffName: string;
  kind: 'SHIFT_DECLINED' | 'SHIFT_SWAP_REQUESTED' | 'SHIFT_REQUEST_WITHDRAWN';
  /** When the shift starts. */
  at: Date;
  actorId: string;
};
