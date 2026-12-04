import { describe, expect, it, vi } from 'vitest';
import { DomainError, unauthorized } from '../../core/errors/domain-error.js';
import type { AppleAccount } from '../../integrations/apple/apple-id-token.verifier.js';
import type { TelegramAccount } from '../../integrations/telegram/telegram-login.verifier.js';
import type { UserRecord } from './accounts.repository.js';
import { AccountsService } from './accounts.service.js';
import { hasRealEmail, NO_EMAIL_DOMAIN, placeholderEmail } from './no-email.js';

const APPLE_SUB = '001234.abcdef.1234';
const appleAda: AppleAccount = { subject: APPLE_SUB, email: 'ada@example.com', emailVerified: true, privateEmail: false };
const tgAda: TelegramAccount = { subject: '987654321', firstName: 'Ada', lastName: 'Lovelace', username: 'ada_l' };

function user(over: Partial<UserRecord> = {}): UserRecord {
  return {
    id: 'u1',
    email: 'ada@example.com',
    passwordHash: '',
    phone: '',
    firstName: 'Ada',
    lastName: 'Lovelace',
    displayName: 'Ada Lovelace',
    locale: 'ru',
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
    createdAt: '2026-12-04 10:00:00+00',
    updatedAt: '2026-12-04 10:00:00+00',
    ...over,
  };
}

function setup(opts: { apple?: AppleAccount | Error; telegram?: TelegramAccount | Error; appleOn?: boolean; telegramOn?: boolean } = {}) {
  const repo = {
    byIdentity: vi.fn().mockResolvedValue(undefined),
    createWithIdentity: vi.fn(async (row: Partial<UserRecord>, _identity: { provider: string; subject: string; email: string }) => user(row) as UserRecord | undefined),
    byId: vi.fn(),
    byEmail: vi.fn(),
    emailTaken: vi.fn().mockResolvedValue(false),
    update: vi.fn(),
    demoAccountsPresent: vi.fn().mockResolvedValue(false),
  };
  const result = <T>(v: T | Error) => (v instanceof Error ? Promise.reject(v) : Promise.resolve(v));
  const apple = {
    enabled: opts.appleOn ?? true,
    webClientId: 'md.seatiko.web',
    verify: vi.fn(() => result(opts.apple ?? appleAda)),
  };
  const telegram = {
    enabled: opts.telegramOn ?? true,
    username: 'SeatikoBot',
    botId: '123456789',
    verify: vi.fn(() => {
      const v = opts.telegram ?? tgAda;
      if (v instanceof Error) throw v;
      return v;
    }),
  };
  const google = { enabled: false, webClientId: '' };
  const tokens = { issue: vi.fn().mockResolvedValue('jwt') };
  const clock = { now: () => new Date('2026-12-04T12:00:00Z') };
  const config = { get: (k: string) => ({ DEMO_LOGIN: 'false' })[k] };
  const mailer = { transport: 'outbox', send: vi.fn() };
  const service = new AccountsService(
    repo as never,
    tokens as never,
    {} as never,
    {} as never,
    clock as never,
    google as never,
    mailer as never,
    config as never,
    { record: vi.fn() } as never,
    apple as never,
    telegram as never,
  );
  return { service, repo, apple, telegram, mailer };
}

const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof DomainError ? `${e.status} ${e.code}` : String(e)));
const tgData = { id: 987654321, first_name: 'Ada', auth_date: 1, hash: 'h' };

describe('placeholder address for accounts without an email', () => {
  it('is unique per provider account, under a domain that never resolves', () => {
    const a = placeholderEmail('telegram', '1');
    expect(a).toMatch(new RegExp(`^telegram-[0-9a-f]{24}@${NO_EMAIL_DOMAIN.replace('.', '\\.')}$`));
    expect(placeholderEmail('telegram', '2')).not.toBe(a);
    expect(placeholderEmail('apple', '1')).not.toBe(a);
    expect(placeholderEmail('telegram', '1')).toBe(a);
    expect(hasRealEmail(a)).toBe(false);
    expect(hasRealEmail(a.toUpperCase())).toBe(false);
    expect(hasRealEmail('ada@example.com')).toBe(true);
  });
});

describe('Sign in with Apple', () => {
  it('creates a guest with the verified Apple email and the name the site sent', async () => {
    const { service, repo, apple } = setup();
    const session = await service.signInWithApple({ credential: 't', nonce: 'n-1234567890abcdef', first_name: ' Ada ', last_name: 'Lovelace', locale: 'en' });
    expect(apple.verify).toHaveBeenCalledWith('t', 'n-1234567890abcdef');
    expect(session).toMatchObject({ token: 'jwt', created: true, user: { email: 'ada@example.com', has_email: true, email_verified: true, display_name: 'Ada Lovelace', locale: 'en', has_password: false } });
    expect(repo.createWithIdentity.mock.calls[0][1]).toEqual({ provider: 'apple', subject: APPLE_SUB, email: 'ada@example.com' });
  });

  it('keeps a private relay address (Apple verified it)', async () => {
    const { service, repo } = setup({ apple: { ...appleAda, email: 'x1y2@privaterelay.appleid.com', privateEmail: true } });
    const session = await service.signInWithApple({ credential: 't' });
    expect(session.user).toMatchObject({ email: 'x1y2@privaterelay.appleid.com', email_verified: true });
    expect(repo.createWithIdentity.mock.calls[0][0]).toMatchObject({ email: 'x1y2@privaterelay.appleid.com' });
  });

  it('creates an account without an email when Apple shares none', async () => {
    const { service, repo } = setup({ apple: { subject: APPLE_SUB, email: '', emailVerified: false, privateEmail: false } });
    const session = await service.signInWithApple({ credential: 't' });
    const row = repo.createWithIdentity.mock.calls[0][0];
    expect(row.email).toBe(placeholderEmail('apple', APPLE_SUB));
    expect(row.emailVerifiedAt).toBeUndefined();
    expect(session.user).toMatchObject({ email: '', has_email: false, email_verified: false });
  });

  it('never puts an unverified Apple email on the account, nor links by it', async () => {
    const { service, repo } = setup({ apple: { ...appleAda, emailVerified: false } });
    await service.signInWithApple({ credential: 't' });
    const row = repo.createWithIdentity.mock.calls[0][0];
    expect(row.email).toBe(placeholderEmail('apple', APPLE_SUB));
    expect(row.emailVerifiedAt).toBeUndefined();
    expect(repo.byEmail).not.toHaveBeenCalled();
  });

  it('signs a linked Apple account in by sub; the name from the site is ignored then', async () => {
    const { service, repo } = setup();
    repo.byIdentity.mockResolvedValue(user({ id: 'u7', firstName: 'Old' }));
    const session = await service.signInWithApple({ credential: 't', first_name: 'New' });
    expect(repo.byIdentity).toHaveBeenCalledWith('apple', APPLE_SUB);
    expect(session).toMatchObject({ created: false, user: { id: 'u7', first_name: 'Old' } });
    expect(repo.createWithIdentity).not.toHaveBeenCalled();
  });

  it('never hands over an existing account with the same email: 409 link_required', async () => {
    const { service, repo } = setup();
    repo.createWithIdentity.mockResolvedValue(undefined);
    expect(await code(service.signInWithApple({ credential: 't' }))).toBe('409 link_required');
  });

  it('refuses blocked and erased accounts', async () => {
    const blocked = setup();
    blocked.repo.byIdentity.mockResolvedValue(user({ blockedAt: '2026-12-01 10:00:00+00' }));
    expect(await code(blocked.service.signInWithApple({ credential: 't' }))).toBe('403 account_blocked');
    const erased = setup();
    erased.repo.byIdentity.mockResolvedValue(user({ deletedAt: '2026-12-01 10:00:00+00' }));
    expect(await code(erased.service.signInWithApple({ credential: 't' }))).toBe('401 invalid_credentials');
  });

  it('passes on a bad token and refuses an unknown role', async () => {
    expect(await code(setup({ apple: unauthorized('invalid_apple_token') }).service.signInWithApple({ credential: 't' }))).toBe('401 invalid_apple_token');
    expect(await code(setup().service.signInWithApple({ credential: 't', role: 'admin' }))).toBe('400 invalid_role');
  });

  it('answers 503 when Apple sign-in is not configured', async () => {
    const { service, apple } = setup({ appleOn: false });
    expect(await code(service.signInWithApple({ credential: 't' }))).toBe('503 apple_signin_disabled');
    expect(apple.verify).not.toHaveBeenCalled();
  });
});

describe('Sign in with Telegram', () => {
  it('creates a guest without an email from the signed widget data', async () => {
    const { service, repo, telegram } = setup();
    const session = await service.signInWithTelegram({ auth_data: tgData, role: 'restaurant', terms_accepted: true, terms_version: '2026-11-01' });
    expect(telegram.verify).toHaveBeenCalledWith(tgData, Date.parse('2026-12-04T12:00:00Z'));
    const row = repo.createWithIdentity.mock.calls[0][0];
    expect(row).toMatchObject({ email: placeholderEmail('telegram', '987654321'), role: 'restaurant', termsVersion: '2026-11-01', passwordHash: '' });
    expect(row.emailVerifiedAt).toBeUndefined();
    expect(repo.createWithIdentity.mock.calls[0][1]).toEqual({ provider: 'telegram', subject: '987654321', email: '' });
    expect(session).toMatchObject({ created: true, user: { email: '', has_email: false, display_name: 'Ada Lovelace' } });
  });

  it('uses the username as display name when Telegram has no name', async () => {
    const { service } = setup({ telegram: { subject: '5', firstName: '', lastName: '', username: 'nick' } });
    expect((await service.signInWithTelegram({ auth_data: tgData })).user.display_name).toBe('nick');
  });

  it('signs a linked Telegram account in by its id', async () => {
    const { service, repo } = setup();
    repo.byIdentity.mockResolvedValue(user({ id: 'u9' }));
    expect(await service.signInWithTelegram({ auth_data: tgData })).toMatchObject({ created: false, user: { id: 'u9' } });
    expect(repo.byIdentity).toHaveBeenCalledWith('telegram', '987654321');
  });

  it('a concurrent first sign-in with the same Telegram account ends in the same user', async () => {
    const { service, repo } = setup();
    repo.byIdentity.mockResolvedValueOnce(undefined).mockResolvedValueOnce(user({ id: 'u-race' }));
    repo.createWithIdentity.mockResolvedValue(undefined);
    expect(await service.signInWithTelegram({ auth_data: tgData })).toMatchObject({ created: false, user: { id: 'u-race' } });
  });

  it('passes on bad or expired data and answers 503 when the bot is not set', async () => {
    expect(await code(setup({ telegram: unauthorized('invalid_telegram_auth') }).service.signInWithTelegram({ auth_data: tgData }))).toBe('401 invalid_telegram_auth');
    expect(await code(setup({ telegram: unauthorized('telegram_auth_expired') }).service.signInWithTelegram({ auth_data: tgData }))).toBe('401 telegram_auth_expired');
    expect(await code(setup({ telegramOn: false }).service.signInWithTelegram({ auth_data: tgData }))).toBe('503 telegram_signin_disabled');
  });
});

describe('accounts without an email', () => {
  it('nobody can register or move to a placeholder address', async () => {
    const { service, repo } = setup();
    const taken = placeholderEmail('telegram', '987654321');
    expect(await code(service.register({ email: taken, password: 'secret123' }))).toBe('400 invalid_email');
    expect(await code(service.updateEmail('u1', taken))).toBe('400 invalid_email');
    expect(repo.emailTaken).not.toHaveBeenCalled();
  });

  it('get no verification or reset mail until they add an address', async () => {
    const { service, repo, mailer } = setup();
    const noEmail = user({ email: placeholderEmail('telegram', '1') });
    repo.byId.mockResolvedValue(noEmail);
    expect(await code(service.sendVerification('u1'))).toBe('400 email_missing');
    repo.byEmail.mockResolvedValue(noEmail);
    expect(await service.forgotPassword(noEmail.email)).toEqual({ status: 'ok' });
    expect(mailer.send).not.toHaveBeenCalled();
  });
});

describe('GET /auth/providers', () => {
  it('lists Apple (Services ID) and Telegram (bot username) when configured', async () => {
    expect(await setup().service.providers()).toEqual({
      google: { enabled: false, client_id: '' },
      apple: { enabled: true, client_id: 'md.seatiko.web' },
      telegram: { enabled: true, bot_username: 'SeatikoBot', bot_id: '123456789' },
      demo_login: false,
    });
  });

  it('turns them off, with no ids, when not configured', async () => {
    const providers = await setup({ appleOn: false, telegramOn: false }).service.providers();
    expect(providers.apple).toEqual({ enabled: false, client_id: '' });
    expect(providers.telegram).toEqual({ enabled: false, bot_username: '', bot_id: '' });
  });
});
