import { describe, expect, it } from "vitest";
import { passwordStrength, validateOwnerForm } from "./owner-register";

const filled = { first_name: "Ion", last_name: "Popescu", email: "owner@restaurant.md", password: "secret1" };

describe("validateOwnerForm", () => {
  it("accepts a complete form", () => {
    expect(validateOwnerForm(filled)).toEqual({});
  });

  it("treats whitespace-only names as empty", () => {
    expect(validateOwnerForm({ ...filled, first_name: "   ", last_name: "\t" })).toEqual({
      first_name: "first_required",
      last_name: "last_required",
    });
  });

  it("checks the email shape after trimming", () => {
    expect(validateOwnerForm({ ...filled, email: "" }).email).toBe("email_required");
    expect(validateOwnerForm({ ...filled, email: "owner@restaurant" }).email).toBe("email_invalid");
    expect(validateOwnerForm({ ...filled, email: "owner restaurant.md" }).email).toBe("email_invalid");
    expect(validateOwnerForm({ ...filled, email: "  owner@restaurant.md " }).email).toBeUndefined();
  });

  it("requires the API's password minimum", () => {
    expect(validateOwnerForm({ ...filled, password: "12345" }).password).toBe("password_short");
    expect(validateOwnerForm({ ...filled, password: "123456" }).password).toBeUndefined();
  });
});

describe("passwordStrength", () => {
  it("grades by length, digits and letters", () => {
    expect(passwordStrength("abc")).toBe("short");
    expect(passwordStrength("abcdef")).toBe("ok");
    expect(passwordStrength("12345678")).toBe("ok");
    expect(passwordStrength("restoran1")).toBe("strong");
    expect(passwordStrength("ресторан1")).toBe("strong");
  });
});
