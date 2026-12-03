import type { ExecutionContext } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { AuthGuard } from './auth.guard.js';

function context() {
  const req = { headers: { authorization: 'Bearer t' } };
  return { getHandler: () => undefined, getClass: () => undefined, switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
}

function guard(account: unknown, iat = 1_796_300_000) {
  const reflector = { getAllAndOverride: () => undefined };
  const tokens = { verify: async () => ({ uid: 'u1', email: 'a@b.md', iat }) };
  const accounts = { lookup: async () => account };
  return new AuthGuard(reflector as never, tokens as never, accounts as never);
}

const run = (g: AuthGuard) => g.canActivate(context()).then(() => 'ok', (e: { status: number; code: string }) => `${e.status} ${e.code}`);

describe('AuthGuard account state', () => {
  it('refuses blocked accounts', async () => {
    expect(await run(guard({ role: 'guest', deleted: false, blocked: true }))).toBe('401 account_blocked');
  });

  it('refuses tokens issued before a password reset, keeps later ones', async () => {
    const revokedAt = 1_796_300_000_500;
    expect(await run(guard({ role: 'guest', deleted: false, sessionsRevokedAt: revokedAt }, 1_796_299_999))).toBe('401 session_revoked');
    expect(await run(guard({ role: 'guest', deleted: false, sessionsRevokedAt: revokedAt }, 1_796_300_000))).toBe('ok');
    expect(await run(guard({ role: 'guest', deleted: false }))).toBe('ok');
  });
});
