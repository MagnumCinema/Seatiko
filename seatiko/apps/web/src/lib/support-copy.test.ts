import { describe, expect, it } from "vitest";
import { getSiteCopy } from "@/lib/site-copy";

// TWENTY_PLAN T4: every topic and status the API returns has a label in each language.
describe("support form copy", () => {
  it.each(["ru", "en", "ro"] as const)("labels every topic, status and form error in %s", (locale) => {
    const t = getSiteCopy(locale).support;
    for (const topic of ["BOOKING", "COMPLAINT", "VENUE", "ACCOUNT", "OTHER"] as const) expect(t.topics[topic]).toBeTruthy();
    for (const status of ["NEW", "IN_PROGRESS", "RESOLVED"] as const) expect(t.statuses[status]).toBeTruthy();
    for (const code of ["message_too_short", "invalid_email", "rate_limited", "generic"] as const) expect(t.errors[code]).toBeTruthy();
    expect(t.sent).toContain("{email}");
    expect(t.aboutBooking).toContain("{venue}");
  });
});
