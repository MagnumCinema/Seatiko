import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api";
import {
  deadLinkOf,
  forgetInvite,
  inviteRoleName,
  joinReturnPath,
  joinScreen,
  qrProblemOf,
  recallInvite,
  rememberInvite,
  signInPath,
} from "@/lib/staff-join";

/** An in-memory sessionStorage. */
function memoryStore() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

describe("deadLinkOf / qrProblemOf", () => {
  it("names why a link no longer works", () => {
    expect(deadLinkOf(new ApiError(404, "invite_not_found"))).toBe("not_found");
    expect(deadLinkOf(new ApiError(400, "invalid_invite"))).toBe("not_found");
    expect(deadLinkOf(new ApiError(409, "invite_expired"))).toBe("expired");
    expect(deadLinkOf(new ApiError(409, "invite_used"))).toBe("used");
    expect(deadLinkOf(new ApiError(409, "invite_declined"))).toBe("declined");
    expect(deadLinkOf(new ApiError(500, "http_500"))).toBeNull();
    expect(deadLinkOf(new TypeError("offline"))).toBeNull();
  });

  it("names what a QR scan ran into", () => {
    expect(qrProblemOf(new ApiError(400, "invalid_qr"))).toBe("invalid");
    expect(qrProblemOf(new ApiError(409, "qr_expired"))).toBe("expired");
    expect(qrProblemOf(new ApiError(409, "already_member"))).toBe("member");
    expect(qrProblemOf(new ApiError(409, "staff_inactive"))).toBe("inactive");
    expect(qrProblemOf(new ApiError(401, "auth_required"))).toBeNull();
  });
});

describe("joinScreen", () => {
  const invite = { email: "Ana@Example.md", account_exists: true };

  it("asks a signed-out person to sign in, or to sign up when there is no account", () => {
    expect(joinScreen(invite, null)).toEqual({ kind: "signin" });
    expect(joinScreen({ ...invite, account_exists: false }, null)).toEqual({ kind: "signup" });
  });

  it("asks for the answer only with the invited address, ignoring case", () => {
    expect(joinScreen(invite, { email: "ana@example.md " })).toEqual({ kind: "confirm" });
    expect(joinScreen(invite, { email: "ion@example.md" })).toEqual({ kind: "mismatch", me: "ion@example.md" });
  });
});

describe("inviteRoleName", () => {
  it("uses the owner's name, then the preset name, then the key", () => {
    const presets = { waiter: "Официант" };
    expect(inviteRoleName({ role: "custom-1", role_name: "Кальянщик" }, presets)).toBe("Кальянщик");
    expect(inviteRoleName({ role: "waiter", role_name: "" }, presets)).toBe("Официант");
    expect(inviteRoleName({ role: "sommelier", role_name: " " }, presets)).toBe("sommelier");
  });
});

describe("the token on the way through sign-in", () => {
  it("waits in the tab, so the address bar and the return path stay clean", () => {
    const store = memoryStore();
    expect(rememberInvite("tok", store)).toBe(true);
    expect(recallInvite(store)).toBe("tok");
    expect(joinReturnPath("tok", true)).toBe("/staff/join");
    forgetInvite(store);
    expect(recallInvite(store)).toBe("");
  });

  it("rides in the return path when the tab cannot keep it", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(rememberInvite("tok", broken)).toBe(false);
    expect(recallInvite(broken)).toBe("");
    expect(() => forgetInvite(broken)).not.toThrow();
    expect(rememberInvite("tok", null)).toBe(false);
    expect(joinReturnPath("a-b_c", false)).toBe("/staff/join?invite=a-b_c");
    expect(signInPath("/staff/join?invite=x")).toBe("/login?next=%2Fstaff%2Fjoin%3Finvite%3Dx");
  });
});
