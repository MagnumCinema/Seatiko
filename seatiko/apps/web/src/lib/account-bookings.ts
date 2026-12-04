import type { Reservation } from "@/lib/api";
import { DEFAULT_BOOKING_DURATION_MIN } from "@/lib/booking-slots";

/** Guest bookings also carry who cancelled and why (reservations presenter). */
export type GuestReservation = Reservation & { cancelled_by?: string; cancel_reason?: string };

/** "I'm here" opens this long before the booked time… */
export const ARRIVAL_OPENS_BEFORE_MIN = 60;

export function bookingEnd(res: Pick<Reservation, "reserved_for" | "duration_min">): Date {
  const start = new Date(res.reserved_for).getTime();
  return new Date(start + (res.duration_min || DEFAULT_BOOKING_DURATION_MIN) * 60_000);
}

/** Upcoming tab: a live booking whose visit has not ended yet. Everything else is history. */
export function isUpcoming(res: Reservation, now: Date = new Date()): boolean {
  if (!["CONFIRMED", "PENDING", "CHECKED_IN"].includes(res.status)) return false;
  return bookingEnd(res).getTime() > now.getTime();
}

/** "I'm here" only around the visit: from an hour before until the booked time is over. */
export function canConfirmArrival(res: Reservation, now: Date = new Date()): boolean {
  if (res.status !== "CONFIRMED" || res.arrival_confirmed_at) return false;
  const start = new Date(res.reserved_for).getTime();
  return now.getTime() >= start - ARRIVAL_OPENS_BEFORE_MIN * 60_000 && now.getTime() < bookingEnd(res).getTime();
}

/** Time, guests and note can be changed until the guest is seated. */
export function canEdit(res: Reservation, now: Date = new Date()): boolean {
  return (res.status === "CONFIRMED" || res.status === "PENDING") && new Date(res.reserved_for).getTime() > now.getTime();
}

export function canCancel(res: Reservation): boolean {
  return res.status === "CONFIRMED" || res.status === "PENDING";
}

/**
 * Leave a review only for a finished visit (CHECKED_IN / COMPLETED in history)
 * that does not already have one (BACKEND_TASKS №61).
 */
export function canLeaveReview(res: Reservation, now: Date = new Date()): boolean {
  if (res.review) return false;
  if (!["CHECKED_IN", "COMPLETED"].includes(res.status)) return false;
  return !isUpcoming(res, now);
}

export type BookingTone = "confirmed" | "pending" | "checked-in" | "cancelled" | "no-show" | "done";

export function bookingTone(res: GuestReservation): BookingTone {
  if (res.status === "CHECKED_IN" || res.arrival_confirmed_at) {
    return res.status === "CHECKED_IN" && isUpcoming(res) ? "checked-in" : "done";
  }
  if (res.status === "CANCELLED") return "cancelled";
  if (res.status === "NO_SHOW") return "no-show";
  if (res.status === "PENDING") return isUpcoming(res) ? "pending" : "done";
  if (res.status === "CONFIRMED") return isUpcoming(res) ? "confirmed" : "done";
  return "done";
}

export function tableNumbers(res: Pick<Reservation, "table_numbers" | "table_number">): number[] {
  if (res.table_numbers && res.table_numbers.length) return res.table_numbers;
  return res.table_number ? [res.table_number] : [];
}

/** Upcoming soonest first; history newest first. */
export function splitBookings<T extends Reservation>(list: T[], now: Date = new Date()) {
  const upcoming = list
    .filter((r) => isUpcoming(r, now))
    .sort((a, b) => new Date(a.reserved_for).getTime() - new Date(b.reserved_for).getTime());
  const history = list
    .filter((r) => !isUpcoming(r, now))
    .sort((a, b) => new Date(b.reserved_for).getTime() - new Date(a.reserved_for).getTime());
  return { upcoming, history };
}

/** Moldovan / international phone: optional +, 7–15 digits, spaces, dashes and brackets allowed. */
export function isValidPhone(value: string): boolean {
  const v = value.trim();
  if (!v) return true;
  if (!/^\+?[\d\s\-()]+$/.test(v)) return false;
  const digits = v.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15;
}
