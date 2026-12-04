import { describe, expect, it } from "vitest";
import type { Reservation } from "@/lib/api";
import { bookingTone, canConfirmArrival, canEdit, canLeaveReview, isUpcoming, isValidPhone, splitBookings } from "@/lib/account-bookings";
import { dietKeyOf, dietStoredValue, plural, getAccountCopy } from "@/lib/account-copy";

const NOW = new Date("2026-12-03T12:00:00Z");
const res = (over: Partial<Reservation>): Reservation => ({
  id: "r1",
  user_id: "u",
  venue_id: "v",
  table_id: "t",
  guests: 2,
  reserved_for: NOW.toISOString(),
  status: "CONFIRMED",
  created_at: NOW.toISOString(),
  ...over,
});
const at = (min: number) => new Date(NOW.getTime() + min * 60_000).toISOString();

describe("account bookings", () => {
  it("keeps a booking upcoming until its visit ends, then moves it to history", () => {
    expect(isUpcoming(res({ reserved_for: at(60) }), NOW)).toBe(true);
    expect(isUpcoming(res({ reserved_for: at(-60) }), NOW)).toBe(true); // 90 min visit still running
    expect(isUpcoming(res({ reserved_for: at(-24 * 60) }), NOW)).toBe(false); // yesterday's no-show
    expect(isUpcoming(res({ reserved_for: at(60), status: "CANCELLED" }), NOW)).toBe(false);
    const { upcoming, history } = splitBookings(
      [res({ id: "a", reserved_for: at(300) }), res({ id: "b", reserved_for: at(30) }), res({ id: "c", reserved_for: at(-3000) })],
      NOW,
    );
    expect(upcoming.map((r) => r.id)).toEqual(["b", "a"]);
    expect(history.map((r) => r.id)).toEqual(["c"]);
  });

  it("offers I'm here only from an hour before until the visit ends", () => {
    expect(canConfirmArrival(res({ reserved_for: at(3 * 24 * 60) }), NOW)).toBe(false);
    expect(canConfirmArrival(res({ reserved_for: at(45) }), NOW)).toBe(true);
    expect(canConfirmArrival(res({ reserved_for: at(-30) }), NOW)).toBe(true);
    expect(canConfirmArrival(res({ reserved_for: at(-120) }), NOW)).toBe(false);
    expect(canConfirmArrival(res({ reserved_for: at(10), status: "PENDING" }), NOW)).toBe(false);
  });

  it("edits only future live bookings and labels past ones", () => {
    expect(canEdit(res({ reserved_for: at(60) }), NOW)).toBe(true);
    expect(canEdit(res({ reserved_for: at(-10) }), NOW)).toBe(false);
    expect(bookingTone(res({ status: "NO_SHOW", reserved_for: at(-3000) }))).toBe("no-show");
    expect(bookingTone(res({ status: "CANCELLED" }))).toBe("cancelled");
  });

  it("offers a review only for finished visited bookings without one yet", () => {
    expect(canLeaveReview(res({ status: "CHECKED_IN", reserved_for: at(-3000) }), NOW)).toBe(true);
    expect(canLeaveReview(res({ status: "COMPLETED", reserved_for: at(-3000) }), NOW)).toBe(true);
    expect(canLeaveReview(res({ status: "CHECKED_IN", reserved_for: at(30) }), NOW)).toBe(false);
    expect(canLeaveReview(res({ status: "CONFIRMED", reserved_for: at(-3000) }), NOW)).toBe(false);
    expect(canLeaveReview(res({ status: "CANCELLED", reserved_for: at(-3000) }), NOW)).toBe(false);
    expect(
      canLeaveReview(res({ status: "CHECKED_IN", reserved_for: at(-3000), review: { rating: 5, text: "ok" } }), NOW),
    ).toBe(false);
  });

  it("validates phone numbers loosely", () => {
    expect(isValidPhone("")).toBe(true);
    expect(isValidPhone("+373 68 123 456")).toBe(true);
    expect(isValidPhone("068-123-456")).toBe(true);
    expect(isValidPhone("abc")).toBe(false);
    expect(isValidPhone("+1 23")).toBe(false);
  });
});

describe("account copy", () => {
  it("pluralizes guests per language", () => {
    expect(plural("ru", 1, getAccountCopy("ru").guests)).toBe("1 гость");
    expect(plural("ru", 3, getAccountCopy("ru").guests)).toBe("3 гостя");
    expect(plural("ru", 5, getAccountCopy("ru").guests)).toBe("5 гостей");
    expect(plural("en", 1, getAccountCopy("en").guests)).toBe("1 guest");
    expect(plural("ro", 20, getAccountCopy("ro").guests)).toBe("20 de oaspeți");
  });

  it("maps stored diet values back to chips", () => {
    expect(dietKeyOf("Вегетарианство")).toBe("vegetarian");
    expect(dietKeyOf("Lactose-free")).toBe("lactose_free");
    expect(dietKeyOf("gluten_free")).toBe("gluten_free");
    expect(dietKeyOf("без сахара")).toBeNull();
    expect(dietStoredValue("halal")).toBe("Халяль");
  });
});
