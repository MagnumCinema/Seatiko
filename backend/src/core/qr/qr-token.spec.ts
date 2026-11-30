import { acceptsTableQr, randomQr, signQr, verifyQr } from './qr-token.js';

describe('QR tokens (compatible with internal/qr)', () => {
  it('signs and verifies per table', () => {
    const token = signQr('secret', 'venue-1', 'table-1');
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(verifyQr('secret', 'venue-1', 'table-1', token)).toBe(true);
    expect(verifyQr('secret', 'venue-1', 'table-2', token)).toBe(false);
  });

  it('matches the Go HMAC-SHA256 base64url output', () => {
    // echo -n 'venue-1:t1' | openssl dgst -sha256 -hmac seatiko-qr-dev-secret -binary | base64 | tr '+/' '-_' | tr -d '='
    expect(signQr('', 'venue-1', 't1')).toBe('XOfXXjI6x2snYc5KIqsj9voFXDvyzD_I4rSWZ5cZMcU');
  });

  it('random tokens', () => {
    expect(randomQr()).toMatch(/^[0-9a-f]{32}$/);
  });
});

describe('acceptsTableQr', () => {
  const signed = { secret: 'secret', venueId: 'venue-1', tableId: 't1' };
  const hmac = signQr('secret', 'venue-1', 't1');

  it('a stored token is the only one accepted', () => {
    expect(acceptsTableQr('stored-token', ' stored-token ', signed)).toBe(true);
    expect(acceptsTableQr('stored-token', 'other', signed)).toBe(false);
    // Regenerated tables: the signed token and the old "venue:table" form stop working.
    expect(acceptsTableQr('stored-token', hmac, signed)).toBe(false);
    expect(acceptsTableQr('stored-token', 'venue-1:t1', signed)).toBe(false);
  });

  it('a table without a stored token accepts only its signed token', () => {
    expect(acceptsTableQr('', hmac, signed)).toBe(true);
    expect(acceptsTableQr('', 'demo', signed)).toBe(false);
    expect(acceptsTableQr('', 'venue-1:t1', signed)).toBe(false);
    expect(acceptsTableQr('', signQr('secret', 'venue-1', 't2'), signed)).toBe(false);
  });

  it('without signing (public default secret in production) such a table cannot be opened', () => {
    expect(acceptsTableQr('', hmac, null)).toBe(false);
  });

  it('an empty code is never accepted', () => {
    expect(acceptsTableQr('', '  ', signed)).toBe(false);
    expect(acceptsTableQr('stored', '', signed)).toBe(false);
  });
});
