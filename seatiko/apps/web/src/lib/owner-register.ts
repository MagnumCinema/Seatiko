/** Owner sign-up form on /register: limits and checks done before the request is sent. */

export type OwnerField = "first_name" | "last_name" | "email" | "password";
export type OwnerForm = Record<OwnerField, string>;
export type OwnerFieldError = "first_required" | "last_required" | "email_required" | "email_invalid" | "password_short";

/** Same minimum as the API (auth/register: password min 6). */
export const PASSWORD_MIN = 6;
/** bcrypt reads only the first 72 bytes of a password. */
export const PASSWORD_MAX = 72;
export const NAME_MAX = 60;
export const EMAIL_MAX = 254;

// One "@", something on both sides and a dot in the domain: the API checks the rest.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateOwnerForm(form: OwnerForm): Partial<Record<OwnerField, OwnerFieldError>> {
  const errors: Partial<Record<OwnerField, OwnerFieldError>> = {};
  if (!form.first_name.trim()) errors.first_name = "first_required";
  if (!form.last_name.trim()) errors.last_name = "last_required";
  const email = form.email.trim();
  if (!email) errors.email = "email_required";
  else if (!EMAIL_RE.test(email)) errors.email = "email_invalid";
  if (form.password.length < PASSWORD_MIN) errors.password = "password_short";
  return errors;
}

/** short: below the API minimum · ok: accepted · strong: 8+ characters with a digit and a letter. */
export function passwordStrength(password: string): "short" | "ok" | "strong" {
  if (password.length < PASSWORD_MIN) return "short";
  if (password.length >= 8 && /\d/.test(password) && /\p{L}/u.test(password)) return "strong";
  return "ok";
}
