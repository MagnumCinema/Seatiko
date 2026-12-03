// How people join a venue team (BACKEND_TASKS №15): an emailed invitation link and the QR code the
// owner shows on a screen during the shift.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** An invitation link works this long; «Отправить ещё раз» starts it anew. */
export const INVITE_TTL_DAYS = 7;
/** At most one invitation email per member in this time. */
export const INVITE_RESEND_COOLDOWN_SECONDS = 60;

/** A new invitation secret (goes into the link only) and the hash that is stored. */
export function newInviteToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashInviteToken(token) };
}

export const hashInviteToken = (token: string): string => createHash('sha256').update(token).digest('hex');

/** Anything else is not a token we issued: no lookup is made. */
export const looksLikeInviteToken = (token: string): boolean => /^[A-Za-z0-9_-]{43}$/.test(token);

/** The shift QR changes this often; a scanned code works in its window and the next one. */
export const QR_WINDOW_MS = 10 * 60_000;

/** The key the shift QR is signed with, derived from the server secret (no separate setting). */
export const qrKey = (serverSecret: string): Buffer => createHmac('sha256', serverSecret).update('seatiko staff join qr v1').digest();

const qrSignature = (key: Buffer, venueId: string, window: number): string => createHmac('sha256', key).update(`${venueId}\u0000${window}`).digest('base64url').slice(0, 32);

/** The code inside the QR: window.venue.signature (the venue id in base64url, so any id fits). */
export function qrToken(key: Buffer, venueId: string, now: Date): { token: string; refreshAt: Date; expiresAt: Date } {
  const window = Math.floor(now.getTime() / QR_WINDOW_MS);
  const token = `${window.toString(36)}.${Buffer.from(venueId).toString('base64url')}.${qrSignature(key, venueId, window)}`;
  return { token, refreshAt: new Date((window + 1) * QR_WINDOW_MS), expiresAt: new Date((window + 2) * QR_WINDOW_MS) };
}

/** The venue of a scanned code; 'expired' for a genuine old one, undefined for anything forged. */
export function readQrToken(key: Buffer, token: string, now: Date): { venueId: string } | 'expired' | undefined {
  const parts = token.split('.');
  if (parts.length !== 3 || token.length > 400) return undefined;
  const [w, v, sig] = parts;
  if (!/^[0-9a-z]{1,12}$/.test(w) || !/^[A-Za-z0-9_-]+$/.test(v)) return undefined;
  const window = parseInt(w, 36);
  const venueId = Buffer.from(v, 'base64url').toString('utf8');
  const expected = Buffer.from(qrSignature(key, venueId, window));
  const given = Buffer.from(sig);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
  const current = Math.floor(now.getTime() / QR_WINDOW_MS);
  if (window > current) return undefined;
  return current - window <= 1 ? { venueId } : 'expired';
}
