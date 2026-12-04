import { describe, expect, it } from "vitest";
import { frequentNoShowEffect, resolveNoShowLimit, resolveNoShowLimitAction } from "./no-show-policy";

describe("no-show policy", () => {
  it("defaults to confirm after 3; range starts at 1 (use action off to disable)", () => {
    expect(resolveNoShowLimit(undefined)).toBe(3);
    expect(resolveNoShowLimit(null)).toBe(3);
    expect(resolveNoShowLimit(0)).toBe(3);
    expect(resolveNoShowLimit(1)).toBe(1);
    expect(resolveNoShowLimitAction(undefined)).toBe("confirm");
    expect(frequentNoShowEffect({}, 2)).toBe("none");
    expect(frequentNoShowEffect({}, 3)).toBe("confirm");
    expect(frequentNoShowEffect({ no_show_limit: 1, no_show_limit_action: "block" }, 1)).toBe("block");
    expect(frequentNoShowEffect({ no_show_limit_action: "off" }, 10)).toBe("none");
  });
});
