import { createServer, type Server } from 'node:http';
import { generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Env } from '../../config/env.schema.js';
import { DomainError } from '../../core/errors/domain-error.js';
import { AppleIdTokenVerifier } from './apple-id-token.verifier.js';

// A stand-in for Apple: its own RSA key served as a JWKS, identity tokens with Apple's claims.
const SERVICES_ID = 'md.seatiko.web';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
let server: Server;
let jwksUrl = '';

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
const now = () => Math.floor(Date.now() / 1000);

function claims(over: Record<string, unknown> = {}) {
  return {
    iss: 'https://appleid.apple.com',
    aud: SERVICES_ID,
    sub: '001234.abcdef0123456789abcdef0123456789.1234',
    email: 'Ada@Example.com',
    email_verified: 'true',
    is_private_email: 'false',
    auth_time: now(),
    iat: now(),
    exp: now() + 600,
    ...over,
  };
}

function idToken(over: Record<string, unknown> = {}, key: KeyObject = privateKey): string {
  const body = `${b64({ alg: 'RS256', kid: 'apple-1' })}.${b64(claims(over))}`;
  return `${body}.${sign('sha256', Buffer.from(body), key).toString('base64url')}`;
}

function verifier(clientIds: string[] = [SERVICES_ID], url = jwksUrl): AppleIdTokenVerifier {
  const env = { APPLE_CLIENT_IDS: clientIds, APPLE_JWKS_URL: url } as Partial<Env>;
  return new AppleIdTokenVerifier({ get: (k: keyof Env) => env[k] } as unknown as ConfigService<Env, true>);
}

const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof DomainError ? `${e.status} ${e.code}` : String(e)));

beforeAll(async () => {
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'apple-1', alg: 'RS256', use: 'sig' };
  server = createServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  jwksUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/auth/keys`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

describe('AppleIdTokenVerifier', () => {
  it('accepts an Apple identity token for our Services ID and reads the account', async () => {
    await expect(verifier().verify(idToken())).resolves.toEqual({
      subject: '001234.abcdef0123456789abcdef0123456789.1234',
      email: 'ada@example.com',
      emailVerified: true,
      privateEmail: false,
    });
  });

  it('accepts any listed client (an app bundle ID) and booleans as true or "true"', async () => {
    expect(await code(verifier([SERVICES_ID, 'md.seatiko.ios']).verify(idToken({ aud: 'md.seatiko.ios' })))).toBe('ok');
    const account = await verifier().verify(idToken({ email_verified: true, is_private_email: true, email: 'x1y2@privaterelay.appleid.com' }));
    expect(account).toMatchObject({ email: 'x1y2@privaterelay.appleid.com', emailVerified: true, privateEmail: true });
  });

  it('reads a token without an email (the person shared none)', async () => {
    const account = await verifier().verify(idToken({ email: undefined, email_verified: undefined, is_private_email: undefined }));
    expect(account).toEqual({ subject: claims().sub, email: '', emailVerified: false, privateEmail: false });
  });

  it('reports an unverified email as such', async () => {
    expect((await verifier().verify(idToken({ email_verified: 'false' }))).emailVerified).toBe(false);
    expect((await verifier().verify(idToken({ email_verified: 'yes' }))).emailVerified).toBe(false);
  });

  it('refuses a token for another audience', async () => {
    expect(await code(verifier().verify(idToken({ aud: 'com.someone.else' })))).toBe('401 invalid_apple_token');
    expect(await code(verifier(['md.seatiko.ios']).verify(idToken()))).toBe('401 invalid_apple_token');
  });

  it('refuses another issuer', async () => {
    expect(await code(verifier().verify(idToken({ iss: 'https://accounts.google.com' })))).toBe('401 invalid_apple_token');
    expect(await code(verifier().verify(idToken({ iss: 'appleid.apple.com' })))).toBe('401 invalid_apple_token');
  });

  it('refuses an expired token (beyond the 30 s tolerance) and one without exp or sub', async () => {
    expect(await code(verifier().verify(idToken({ exp: now() - 120 })))).toBe('401 invalid_apple_token');
    expect(await code(verifier().verify(idToken({ exp: undefined })))).toBe('401 invalid_apple_token');
    expect(await code(verifier().verify(idToken({ sub: undefined })))).toBe('401 invalid_apple_token');
  });

  it('refuses a forged or tampered token', async () => {
    const v = verifier();
    const forged = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    expect(await code(v.verify(idToken({}, forged)))).toBe('401 invalid_apple_token');
    // Someone else's sub pasted into a genuine token: the signature no longer matches.
    const [head, , sig] = idToken().split('.');
    expect(await code(v.verify(`${head}.${b64(claims({ sub: 'victim' }))}.${sig}`))).toBe('401 invalid_apple_token');
    // alg none, no signature.
    expect(await code(v.verify(`${b64({ alg: 'none' })}.${b64(claims())}.`))).toBe('401 invalid_apple_token');
    expect(await code(v.verify('not-a-jwt'))).toBe('401 invalid_apple_token');
  });

  it('checks the nonce of this sign-in when given', async () => {
    const v = verifier();
    expect(await code(v.verify(idToken({ nonce: 'n-1234567890abcdef' }), 'n-1234567890abcdef'))).toBe('ok');
    expect(await code(v.verify(idToken({ nonce: 'n-other-0987654321' }), 'n-1234567890abcdef'))).toBe('401 invalid_apple_token');
    expect(await code(v.verify(idToken(), 'n-1234567890abcdef'))).toBe('401 invalid_apple_token');
  });

  it('answers 503 when Apple keys cannot be fetched', async () => {
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    expect(await code(verifier([SERVICES_ID], 'http://127.0.0.1:9/auth/keys').verify(idToken()))).toBe('503 apple_unavailable');
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });

  it('is off without client IDs', async () => {
    const v = verifier([]);
    expect(v.enabled).toBe(false);
    expect(v.webClientId).toBe('');
    expect(await code(v.verify(idToken()))).toBe('503 apple_signin_disabled');
  });
});
