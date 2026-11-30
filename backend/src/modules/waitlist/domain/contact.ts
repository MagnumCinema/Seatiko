// Contact details of a waitlist guest (BACKEND_TASKS №56): a phone the host can call or text,
// a name and a wish the floor panel shows as typed.

/** Longest guest name and wish a host or guest may enter. */
export const MAX_GUEST_NAME = 80;
export const MAX_WAITLIST_NOTE = 300;

/**
 * A phone as stored: Moldovan numbers as +373 and 8 digits (from "069 123 456", "69123456",
 * "373 69 123 456"…), other countries as + and 8–15 digits. '' stays ''. Undefined = not a phone.
 */
export function normalizePhone(raw: string): string | undefined {
  const text = raw.trim();
  if (!text) return '';
  if (/[^\d\s()+\-.]/.test(text)) return undefined;
  const plus = text.startsWith('+') || text.startsWith('00');
  let digits = text.replace(/\D/g, '');
  if (text.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('373') && digits.length === 11) return `+${digits}`;
  if (!plus && digits.length === 9 && digits.startsWith('0')) return `+373${digits.slice(1)}`;
  if (!plus && digits.length === 8 && /^[2-7]/.test(digits)) return `+373${digits}`;
  if (plus && digits.length >= 8 && digits.length <= 15 && !digits.startsWith('373')) return `+${digits}`;
  return undefined;
}

/** One line: control and invisible characters removed, spaces collapsed, ends trimmed. */
export function cleanLine(raw: string): string {
  return (
    raw
      // oxlint-disable-next-line no-control-regex -- removing control characters is the point
      .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}
