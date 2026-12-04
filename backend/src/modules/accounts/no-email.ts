import { createHash } from 'node:crypto';

/**
 * Accounts whose provider shared no verified email (Telegram; Apple without one) get an
 * address under this domain: unique (the users email index needs one), never delivered
 * (.invalid never resolves, RFC 2606), shown to the person as no email at all.
 */
export const NO_EMAIL_DOMAIN = 'no-email.invalid';

/** "telegram-3f…@no-email.invalid": one per provider account. */
export function placeholderEmail(provider: string, subject: string): string {
  return `${provider}-${createHash('sha256').update(subject).digest('hex').slice(0, 24)}@${NO_EMAIL_DOMAIN}`;
}

/** Whether mail to this address can reach a person (false for the placeholder). */
export function hasRealEmail(email: string): boolean {
  return !email.trim().toLowerCase().endsWith(`@${NO_EMAIL_DOMAIN}`);
}
