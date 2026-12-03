import { describe, expect, it } from 'vitest';
import { hashInviteToken, looksLikeInviteToken, newInviteToken, QR_WINDOW_MS, qrKey, qrToken, readQrToken } from './join-tokens.js';

describe('invitation link', () => {
  it('only the hash is kept; tokens are long and random', () => {
    const a = newInviteToken();
    const b = newInviteToken();
    expect(a.token).not.toBe(b.token);
    expect(looksLikeInviteToken(a.token)).toBe(true);
    expect(a.hash).toBe(hashInviteToken(a.token));
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(looksLikeInviteToken('short')).toBe(false);
    expect(looksLikeInviteToken(`${a.token}x`)).toBe(false);
  });
});

describe('shift QR', () => {
  const key = qrKey('x'.repeat(32));
  const at = new Date('2026-12-03T10:03:00Z');

  it('works in its window and the next, then expires', () => {
    const { token, refreshAt, expiresAt } = qrToken(key, 'venue-1', at);
    expect(refreshAt.getTime() - Math.floor(at.getTime() / QR_WINDOW_MS) * QR_WINDOW_MS).toBe(QR_WINDOW_MS);
    expect(expiresAt.getTime() - refreshAt.getTime()).toBe(QR_WINDOW_MS);
    expect(readQrToken(key, token, at)).toEqual({ venueId: 'venue-1' });
    expect(readQrToken(key, token, new Date(expiresAt.getTime() - 1))).toEqual({ venueId: 'venue-1' });
    expect(readQrToken(key, token, expiresAt)).toBe('expired');
  });

  it('refuses forged, foreign and future codes', () => {
    const { token } = qrToken(key, 'venue-1', at);
    const [w, , sig] = token.split('.');
    expect(readQrToken(key, `${w}.${Buffer.from('venue-2').toString('base64url')}.${sig}`, at)).toBeUndefined();
    expect(readQrToken(qrKey('y'.repeat(32)), token, at)).toBeUndefined();
    expect(readQrToken(key, qrToken(key, 'venue-1', new Date(at.getTime() + 2 * QR_WINDOW_MS)).token, at)).toBeUndefined();
    expect(readQrToken(key, 'nonsense', at)).toBeUndefined();
    expect(readQrToken(key, 'a.b.c.d', at)).toBeUndefined();
  });
});
