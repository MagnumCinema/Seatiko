import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** QR_SECRET when none is configured; public (it is in the repository), so never trusted in production. */
export const DEFAULT_QR_SECRET = 'seatiko-qr-dev-secret';

/** Stable HMAC token of a venue table, as qr.Sign in Go (base64url, no padding). */
export function signQr(secret: string, venueId: string, tableId: string): string {
  return createHmac('sha256', secret.trim() || DEFAULT_QR_SECRET)
    .update(`${venueId}:${tableId}`)
    .digest('base64url');
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function verifyQr(secret: string, venueId: string, tableId: string, token: string): boolean {
  return safeEqual(signQr(secret, venueId, tableId), token.trim());
}

/** Opaque random token stored on a table (qr.RandomToken). */
export const randomQr = () => randomBytes(16).toString('hex');

/** How a table without a stored token (imported from Go) may still be opened: its signed token. */
export type SignedQr = { secret: string; venueId: string; tableId: string };

/**
 * Whether a scanned code opens a table. A stored token is the only one accepted, so
 * regenerating it revokes every printed code. A table without one accepts only its signed
 * token, and only when `signed` is given (a real QR_SECRET): the public default could be
 * computed by anyone.
 */
export function acceptsTableQr(stored: string, code: string, signed: SignedQr | null): boolean {
  const given = code.trim();
  if (!given) return false;
  if (stored) return safeEqual(stored, given);
  return signed !== null && verifyQr(signed.secret, signed.venueId, signed.tableId, given);
}
