import { createHash } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DomainError } from '../../core/errors/domain-error.js';
import type { UserRecord } from './accounts.repository.js';
import { AccountsService } from './accounts.service.js';

const NOW = new Date('2026-12-03T10:00:00Z');
let hash = '';
beforeAll(async () => {
  hash = await bcrypt.hash('secret123', 4);
});

function user(over: Partial<UserRecord> = {}): UserRecord {
  return {
    id: 'u1',
    email: 'ada@example.md',
    passwordHash: hash,
    phone: '',
    firstName: 'Ada',
    lastName: 'Lovelace',
    displayName: 'Ada Lovelace',
    locale: 'en',
    role: 'guest',
    dietPreferences: [],
    favoriteVenues: [],
    avatarUrl: '',
    avatarKey: '',
    adultPreorderAllowed: false,
    adultVerification: null,
    deletedAt: null,
    emailVerifiedAt: null,
    termsAcceptedAt: null,
    termsVersion: '',
    blockedAt: null,
    sessionsRevokedAt: null,
    createdAt: '2026-11-25 10:00:00+00',
    updatedAt: '2026-11-25 10:00:00+00',
    ...over,
  };
}

function setup(env: Record<string, unknown> = {}) {
  const tx = {};
  const repo = {
    emailTaken: vi.fn().mockResolvedValue(false),
    insert: vi.fn(async (row) => user(row)),
    byEmail: vi.fn(),
    byId: vi.fn(),
    update: vi.fn(async (_id, patch) => user(patch)),
    updateIn: vi.fn(async (_tx, _id, patch) => user(patch)),
    failures: vi.fn().mockResolvedValue({ total: 0, fromIp: 0 }),
    addFailure: vi.fn(),
    clearFailures: vi.fn(),
    createToken: vi.fn(),
    lastTokenAt: vi.fn(),
    tokenByHash: vi.fn(),
    useToken: vi.fn().mockResolvedValue(true),
    lockAdmins: vi.fn(),
    demoAccountsPresent: vi.fn().mockResolvedValue(true),
    transaction: vi.fn((fn) => fn(tx)),
  };
  const tokens = { issue: vi.fn().mockResolvedValue('jwt') };
  const clock = { now: () => NOW };
  const mailer = { transport: 'outbox', send: vi.fn().mockResolvedValue({ id: 'm1', status: 'LOGGED', transport: 'outbox' }) };
  const values: Record<string, unknown> = { PUBLIC_SITE_URL: 'https://seatiko.md/', APP_ENV: 'development', DEMO_LOGIN: 'auto', ...env };
  const config = { get: (key: string) => values[key] };
  const audit = { record: vi.fn() };
  const google = { enabled: false, webClientId: '' };
  const service = new AccountsService(repo as never, tokens as never, {} as never, {} as never, clock as never, google as never, mailer as never, config as never, audit as never, { enabled: false } as never, { enabled: false } as never);
  return { service, repo, mailer, audit, tx };
}

const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof DomainError ? `${e.status} ${e.code}` : String(e)));
const linkToken = (text: string) => /token=([A-Za-z0-9_-]+)/.exec(text)![1];

describe('register', () => {
  it('stores the email lower-cased, trims names and records the terms', async () => {
    const { service, repo } = setup();
    const res = await service.register({ email: ' Ada@Example.MD ', password: 'secret123', first_name: ' Ada ', last_name: 'Lovelace', terms_accepted: true, terms_version: '2026-11' });
    expect(repo.insert.mock.calls[0][0]).toMatchObject({ email: 'ada@example.md', firstName: 'Ada', displayName: 'Ada Lovelace', termsAcceptedAt: NOW.toISOString(), termsVersion: '2026-11' });
    expect(res.user).toMatchObject({ email: 'ada@example.md', email_verified: false, terms_accepted_at: '2026-12-03T10:00:00Z' });
  });

  it('an owner needs a first and last name and gets a verification email', async () => {
    const { service, repo, mailer } = setup();
    expect(await code(service.register({ email: 'o@x.md', password: 'secret123', first_name: '   ', last_name: 'X', role: 'restaurant' }))).toBe('400 name_required');
    expect(repo.insert).not.toHaveBeenCalled();
    await service.register({ email: 'o@x.md', password: 'secret123', first_name: 'Olga', last_name: 'X', role: 'restaurant', locale: 'ro' });
    expect(mailer.send.mock.calls[0][0]).toMatchObject({ kind: 'email_verification', to: 'o@x.md', sensitive: true, subject: 'Seatiko: confirmați e-mailul' });
    expect(mailer.send.mock.calls[0][0].text).toContain('https://seatiko.md/auth/verify-email?token=');
  });

  it('refuses passwords bcrypt would cut (over 72 bytes) and long names', async () => {
    const { service } = setup();
    expect(await code(service.register({ email: 'a@x.md', password: 'я'.repeat(37) }))).toBe('400 password_too_long');
    expect(await code(service.register({ email: 'a@x.md', password: 'secret123', first_name: 'a'.repeat(61) }))).toBe('400 name_too_long');
  });
});

describe('login attempts', () => {
  it('counts a wrong password and answers invalid_credentials', async () => {
    const { service, repo } = setup();
    repo.byEmail.mockResolvedValue(user());
    expect(await code(service.login('ADA@example.md', 'nope', '1.2.3.4'))).toBe('401 invalid_credentials');
    expect(repo.byEmail).toHaveBeenCalledWith('ada@example.md');
    expect(repo.addFailure.mock.calls[0].slice(0, 2)).toEqual(['ada@example.md', '1.2.3.4']);
  });

  it('after 5 failures from one IP answers 429 until the oldest leaves the 15 minute window', async () => {
    const { service, repo } = setup();
    repo.failures.mockResolvedValue({ total: 5, fromIp: 5, oldest: '2026-12-03 09:50:00+00', oldestFromIp: '2026-12-03 09:50:00+00' });
    const err = await service.login('ada@example.md', 'secret123', '1.2.3.4').catch((e: DomainError) => e);
    expect(err).toMatchObject({ status: 429, code: 'too_many_attempts', extra: { retry_after: 300 }, headers: { 'Retry-After': '300' } });
    expect(repo.byEmail).not.toHaveBeenCalled();
  });

  it('20 failures from many IPs lock the address too', async () => {
    const { service, repo } = setup();
    repo.failures.mockResolvedValue({ total: 20, fromIp: 0, oldest: '2026-12-03 09:46:00+00' });
    expect(await code(service.login('ada@example.md', 'secret123', '9.9.9.9'))).toBe('429 too_many_attempts');
  });

  it('a right password clears the failures; a blocked account is refused only after it', async () => {
    const { service, repo } = setup();
    repo.failures.mockResolvedValue({ total: 2, fromIp: 2 });
    repo.byEmail.mockResolvedValue(user());
    expect(await service.login('ada@example.md', 'secret123', '1.2.3.4')).toMatchObject({ token: 'jwt' });
    expect(repo.clearFailures).toHaveBeenCalledWith('ada@example.md');
    repo.byEmail.mockResolvedValue(user({ blockedAt: '2026-12-01 10:00:00+00' }));
    expect(await code(service.login('ada@example.md', 'secret123', '1.2.3.4'))).toBe('403 account_blocked');
    expect(await code(service.login('ada@example.md', 'wrong', '1.2.3.4'))).toBe('401 invalid_credentials');
  });
});

describe('password reset (№13)', () => {
  it('answers ok for unknown, deleted and blocked addresses without sending anything', async () => {
    const { service, repo, mailer } = setup();
    expect(await service.forgotPassword('nobody@x.md')).toEqual({ status: 'ok' });
    repo.byEmail.mockResolvedValueOnce(user({ deletedAt: '2026-12-01 10:00:00+00' })).mockResolvedValueOnce(user({ blockedAt: '2026-12-01 10:00:00+00' }));
    await service.forgotPassword('ada@example.md');
    await service.forgotPassword('ada@example.md');
    expect(mailer.send).not.toHaveBeenCalled();
  });

  it('emails a one-hour link and stores only its hash; at most one per minute', async () => {
    const { service, repo, mailer } = setup();
    repo.byEmail.mockResolvedValue(user());
    await service.forgotPassword('Ada@Example.md');
    const mail = mailer.send.mock.calls[0][0];
    expect(mail).toMatchObject({ to: 'ada@example.md', kind: 'password_reset', userId: 'u1', sensitive: true, subject: 'Seatiko: reset your password' });
    const token = linkToken(mail.text);
    expect(mail.text).toContain(`https://seatiko.md/reset-password?token=${token}`);
    expect(repo.createToken.mock.calls[0][0]).toEqual({
      userId: 'u1',
      purpose: 'password_reset',
      tokenHash: createHash('sha256').update(token).digest('hex'),
      email: 'ada@example.md',
      expiresAt: '2026-12-03T11:00:00.000Z',
      createdAt: NOW.toISOString(),
    });
    repo.lastTokenAt.mockResolvedValue('2026-12-03 09:59:30+00');
    await service.forgotPassword('ada@example.md');
    expect(mailer.send).toHaveBeenCalledTimes(1);
  });

  const row = (over = {}) => ({ id: 't1', userId: 'u1', purpose: 'password_reset', tokenHash: 'h', email: 'ada@example.md', expiresAt: '2026-12-03 10:30:00+00', usedAt: null, createdAt: '2026-12-03 09:30:00+00', ...over });

  it('refuses unknown, used, expired and other-purpose links', async () => {
    const { service, repo } = setup();
    expect(await code(service.resetPassword('x', 'newsecret'))).toBe('400 token_invalid');
    repo.tokenByHash.mockResolvedValueOnce(row({ purpose: 'email_verification' }));
    expect(await code(service.resetPassword('x', 'newsecret'))).toBe('400 token_invalid');
    repo.tokenByHash.mockResolvedValueOnce(row({ usedAt: '2026-12-03 09:40:00+00' }));
    expect(await code(service.resetPassword('x', 'newsecret'))).toBe('400 token_used');
    repo.tokenByHash.mockResolvedValueOnce(row({ expiresAt: '2026-12-03 09:59:59+00' }));
    expect(await code(service.resetPassword('x', 'newsecret'))).toBe('400 token_expired');
  });

  it('sets the password, ends older sessions, verifies the address and signs in', async () => {
    const { service, repo, tx } = setup();
    repo.tokenByHash.mockResolvedValue(row());
    repo.byId.mockResolvedValue(user());
    const res = await service.resetPassword('x', 'newsecret');
    expect(res).toMatchObject({ token: 'jwt', user: { email_verified: true } });
    expect(repo.useToken).toHaveBeenCalledWith(tx, 't1', NOW.toISOString());
    const patch = repo.updateIn.mock.calls[0][2];
    expect(patch).toMatchObject({ sessionsRevokedAt: NOW.toISOString(), emailVerifiedAt: NOW.toISOString() });
    expect(await bcrypt.compare('newsecret', patch.passwordHash)).toBe(true);
  });

  it('a link used by a concurrent request, or a blocked account, changes nothing', async () => {
    const { service, repo } = setup();
    repo.tokenByHash.mockResolvedValue(row());
    repo.byId.mockResolvedValue(user());
    repo.useToken.mockResolvedValue(false);
    expect(await code(service.resetPassword('x', 'newsecret'))).toBe('400 token_used');
    repo.byId.mockResolvedValue(user({ blockedAt: '2026-12-01 10:00:00+00' }));
    expect(await code(service.resetPassword('x', 'newsecret'))).toBe('403 account_blocked');
    expect(repo.updateIn).not.toHaveBeenCalled();
  });
});

describe('email verification (№16)', () => {
  const row = (over = {}) => ({ id: 't2', userId: 'u1', purpose: 'email_verification', tokenHash: 'h', email: 'ada@example.md', expiresAt: '2026-12-04 09:00:00+00', usedAt: null, createdAt: '2026-12-03 09:00:00+00', ...over });

  it('sends a link once a minute; a verified address needs none', async () => {
    const { service, repo, mailer } = setup();
    repo.byId.mockResolvedValue(user());
    expect(await service.sendVerification('u1')).toEqual({ status: 'sent', email: 'ada@example.md' });
    expect(repo.createToken.mock.calls[0][0]).toMatchObject({ purpose: 'email_verification', expiresAt: '2026-12-04T10:00:00.000Z' });
    repo.lastTokenAt.mockResolvedValue('2026-12-03 09:59:50+00');
    expect(await code(service.sendVerification('u1'))).toBe('429 too_many_attempts');
    repo.byId.mockResolvedValue(user({ emailVerifiedAt: '2026-12-02 10:00:00+00' }));
    expect(await service.sendVerification('u1')).toMatchObject({ status: 'already_verified' });
    expect(mailer.send).toHaveBeenCalledTimes(1);
  });

  it('verifies the address the link was sent to, not a later one', async () => {
    const { service, repo } = setup();
    repo.tokenByHash.mockResolvedValue(row());
    repo.byId.mockResolvedValue(user({ email: 'new@example.md' }));
    expect(await code(service.verifyEmail('x'))).toBe('400 token_invalid');
    repo.byId.mockResolvedValue(user());
    expect(await service.verifyEmail('x')).toEqual({ status: 'verified', email: 'ada@example.md' });
    expect(repo.updateIn.mock.calls[0][2]).toMatchObject({ emailVerifiedAt: NOW.toISOString() });
  });

  it('venue submission waits for the verified address, unless production has no SMTP', async () => {
    const dev = setup();
    dev.repo.byId.mockResolvedValue(user());
    expect(await code(dev.service.assertEmailVerified('u1'))).toBe('403 email_not_verified');
    dev.repo.byId.mockResolvedValue(user({ emailVerifiedAt: '2026-12-02 10:00:00+00' }));
    expect(await code(dev.service.assertEmailVerified('u1'))).toBe('ok');
    expect(setup({ APP_ENV: 'production' }).service.emailVerificationRequired).toBe(false);
    expect(setup({ APP_ENV: 'production', REQUIRE_EMAIL_VERIFICATION: true }).service.emailVerificationRequired).toBe(true);
    expect(setup({ REQUIRE_EMAIL_VERIFICATION: false }).service.emailVerificationRequired).toBe(false);
  });

  it('a new email is not verified until its own link is opened', async () => {
    const { service, repo } = setup();
    repo.byId.mockResolvedValue(user({ emailVerifiedAt: '2026-12-02 10:00:00+00' }));
    await service.updateEmail('u1', 'New@Example.md');
    expect(repo.update.mock.calls[0][1]).toMatchObject({ email: 'new@example.md', emailVerifiedAt: null });
  });
});

describe('admin: role and block (№74)', () => {
  const admin = user({ id: 'a2', role: 'admin' });

  it('changes the role and journals it in the same transaction', async () => {
    const { service, repo, audit, tx } = setup();
    repo.lockAdmins.mockResolvedValue({ target: user(), otherAdmins: 1 });
    repo.updateIn.mockImplementation(async (_tx, _id, patch) => user(patch));
    const res = await service.adminUpdatePerson('a1', 'u1', { role: 'staff', note: 'hired' });
    expect(res.person).toMatchObject({ role: 'staff', blocked: false });
    expect(audit.record).toHaveBeenCalledWith({ actorId: 'a1', target: { type: 'user', id: 'u1' }, note: 'hired', action: 'user.role_changed', before: { role: 'guest' }, after: { role: 'staff' } }, tx);
  });

  it('blocks and unblocks', async () => {
    const { service, repo, audit } = setup();
    repo.lockAdmins.mockResolvedValue({ target: user(), otherAdmins: 1 });
    expect((await service.adminUpdatePerson('a1', 'u1', { blocked: true })).person).toMatchObject({ blocked: true, blocked_at: '2026-12-03T10:00:00Z' });
    expect(repo.updateIn.mock.calls[0][2]).toMatchObject({ blockedAt: NOW.toISOString() });
    expect(audit.record.mock.calls[0][0]).toMatchObject({ action: 'user.blocked' });
    repo.lockAdmins.mockResolvedValue({ target: user({ blockedAt: '2026-12-01 10:00:00+00' }), otherAdmins: 1 });
    await service.adminUpdatePerson('a1', 'u1', { blocked: false });
    expect(repo.updateIn.mock.calls[1][2]).toMatchObject({ blockedAt: null });
    expect(audit.record.mock.calls[1][0]).toMatchObject({ action: 'user.unblocked' });
  });

  it('never removes the last admin, never acts on oneself, never on erased accounts', async () => {
    const { service, repo, audit } = setup();
    repo.lockAdmins.mockResolvedValue({ target: admin, otherAdmins: 0 });
    expect(await code(service.adminUpdatePerson('a1', 'a2', { role: 'guest' }))).toBe('409 last_admin');
    expect(await code(service.adminUpdatePerson('a1', 'a2', { blocked: true }))).toBe('409 last_admin');
    repo.lockAdmins.mockResolvedValue({ target: admin, otherAdmins: 1 });
    expect(await code(service.adminUpdatePerson('a2', 'a2', { role: 'guest' }))).toBe('409 cannot_change_self');
    repo.lockAdmins.mockResolvedValue({ target: user({ deletedAt: '2026-12-01 10:00:00+00' }), otherAdmins: 1 });
    expect(await code(service.adminUpdatePerson('a1', 'u1', { role: 'staff' }))).toBe('409 user_deleted');
    repo.lockAdmins.mockResolvedValue({ target: undefined, otherAdmins: 1 });
    expect(await code(service.adminUpdatePerson('a1', 'zz', { role: 'staff' }))).toBe('404 user_not_found');
    expect(repo.updateIn).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('a call that changes nothing writes nothing', async () => {
    const { service, repo, audit } = setup();
    repo.lockAdmins.mockResolvedValue({ target: user(), otherAdmins: 0 });
    expect((await service.adminUpdatePerson('u1', 'u1', { role: 'guest', blocked: false })).person).toMatchObject({ id: 'u1', role: 'guest' });
    expect(repo.updateIn).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
});

describe('auth/providers demo_login', () => {
  it('auto: wherever the demo accounts exist, production included', async () => {
    const dev = setup();
    expect((await dev.service.providers()).demo_login).toBe(true);
    // Cached for a minute.
    dev.repo.demoAccountsPresent.mockResolvedValue(false);
    expect((await dev.service.providers()).demo_login).toBe(true);
    const empty = setup();
    empty.repo.demoAccountsPresent.mockResolvedValue(false);
    expect((await empty.service.providers()).demo_login).toBe(false);
    expect((await setup({ APP_ENV: 'production' }).service.providers()).demo_login).toBe(true);
    const liveEmpty = setup({ APP_ENV: 'production' });
    liveEmpty.repo.demoAccountsPresent.mockResolvedValue(false);
    expect((await liveEmpty.service.providers()).demo_login).toBe(false);
    expect((await setup({ DEMO_LOGIN: 'false' }).service.providers()).demo_login).toBe(false);
    expect((await setup({ DEMO_LOGIN: 'true', APP_ENV: 'production' }).service.providers()).demo_login).toBe(true);
  });
});
