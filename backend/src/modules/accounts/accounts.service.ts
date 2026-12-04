import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import bcrypt from 'bcryptjs';
import type { Env } from '../../config/env.schema.js';
import { badRequest, conflict, forbidden, notFound, pgCode, tooManyRequests, unauthorized, unavailable } from '../../core/errors/domain-error.js';
import { Mailer } from '../../integrations/messaging/mailer.js';
import { PlatformAuditService } from '../platform-audit/platform-audit.js';
import { passwordResetMail, siteLink, verificationMail } from './account-mail.js';
import { TokenService } from '../../core/auth/token.service.js';
import { Clock, formatDbTime } from '../../core/time/time.js';
import { squareJpeg } from '../../integrations/storage/image.js';
import { type GoogleAccount, GoogleIdTokenVerifier } from '../../integrations/google/google-id-token.verifier.js';
import { AppleIdTokenVerifier } from '../../integrations/apple/apple-id-token.verifier.js';
import { type TelegramAuthData, TelegramLoginVerifier } from '../../integrations/telegram/telegram-login.verifier.js';
import { MediaStorage } from '../../integrations/storage/media-storage.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { presentAdminPerson, presentUser } from './accounts.presenter.js';
import { hasRealEmail, placeholderEmail } from './no-email.js';
import { AccountsRepository, type TokenPurpose, type UserRecord } from './accounts.repository.js';

/** bcrypt.DefaultCost in Go; hashes stay interchangeable both ways. */
const BCRYPT_COST = 10;
const EMAIL = /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+$/;

/** What a first sign-in with a provider records on the new account. */
type SignUpChoices = { role?: string; locale?: string; terms_accepted?: boolean; terms_version?: string };
export type GoogleSignInInput = SignUpChoices & { credential: string; nonce?: string };
/** first_name / last_name: Apple hands the name to the site only on the first sign-in. */
export type AppleSignInInput = SignUpChoices & { credential: string; nonce?: string; first_name?: string; last_name?: string };
export type TelegramSignInInput = SignUpChoices & { auth_data: TelegramAuthData };

/** A provider's account after its proof was verified (Google, Apple or Telegram). */
type ProviderAccount = {
  provider: 'google' | 'apple' | 'telegram';
  subject: string;
  /** Address the provider reported ('' when none). */
  email: string;
  /** Whether the provider confirmed the person owns `email`. */
  emailVerified: boolean;
  firstName: string;
  lastName: string;
  /** Display name when there is no first or last name (Telegram username). */
  nickname?: string;
};
export type RegisterInput = {
  email: string;
  password: string;
  first_name?: string;
  last_name?: string;
  locale?: string;
  role?: string;
  terms_accepted?: boolean;
  terms_version?: string;
};
export type AdminPersonPatch = { role?: string; blocked?: boolean; note?: string };

/** Longest first / last name (the site's fields stop there too). */
export const NAME_MAX = 60;
/** bcrypt reads only the first 72 bytes of a password: a longer one is refused, not cut silently. */
export const PASSWORD_MAX_BYTES = 72;
export const PLATFORM_ROLES = ['guest', 'restaurant', 'staff', 'admin'] as const;

const RESET_TTL_MS = 3600_000;
const VERIFY_TTL_MS = 24 * 3600_000;
/** At most one email of each kind per account per minute. */
const RESEND_GAP_MS = 60_000;
/** Failed sign-ins: 5 per address from one IP, 20 per address overall, in 15 minutes. */
export const LOGIN_WINDOW_MS = 15 * 60_000;
export const LOGIN_MAX_PER_IP = 5;
export const LOGIN_MAX_TOTAL = 20;
/** Demo accounts of the seed (demo-state.json); the site shows their buttons only where they exist. */
export const DEMO_EMAILS = ['admin@seatiko.local', 'guest@seatiko.local', 'owner@seatiko.local', 'staff@seatiko.local'];

/** Emails are stored and compared trimmed and lower-cased. */
export const normalizeEmail = (email: string) => email.trim().toLowerCase();
const sha256 = (token: string) => createHash('sha256').update(token).digest('hex');
const sameEmail = (a: string, b: string) => normalizeEmail(a) === normalizeEmail(b);
/** Milliseconds of a timestamptz as the database returns it ("2026-12-03 10:00:00.123456+00"). */
const dbMillis = (value: string | Date) => (value instanceof Date ? value.getTime() : Date.parse(formatDbTime(value)));
export type ProfilePatch = {
  first_name?: string;
  last_name?: string;
  display_name?: string;
  phone?: string;
  locale?: string;
  diet_preferences?: string[];
  favorite_venues?: string[];
};

/** Anonymous address of an erased account (same as deletedEmail in Go). */
const deletedEmail = (id: string) => `deleted-${id.slice(0, 12)}@deleted.invalid`;


/** From this many no-shows (180 days) the guest sees a warning (APP_LOGIC §5.3; a deposit is phase 2). */
export const NO_SHOW_WARNING = 3;
@Injectable()
export class AccountsService {
  private readonly logger = new Logger(AccountsService.name);
  private demoCache?: { at: number; value: boolean };

  constructor(
    private readonly repo: AccountsRepository,
    private readonly tokens: TokenService,
    private readonly media: MediaStorage,
    private readonly notifications: NotificationsService,
    private readonly clock: Clock,
    private readonly google: GoogleIdTokenVerifier,
    private readonly mailer: Mailer,
    private readonly config: ConfigService<Env, true>,
    private readonly audit: PlatformAuditService,
    private readonly apple: AppleIdTokenVerifier,
    private readonly telegram: TelegramLoginVerifier,
  ) {}

  private now() {
    return this.clock.now().toISOString();
  }

  private async session(user: UserRecord, method = 'password') {
    // An admin's sign-in goes to the platform journal (BACKEND_TASKS №79).
    if (user.role === 'admin') await this.audit.record({ actorId: user.id, action: 'admin.login', target: { type: 'user', id: user.id }, after: { method } });
    return { token: await this.tokens.issue(user.id, user.email), user: presentUser(user) };
  }

  async register(input: RegisterInput) {
    const email = normalizeEmail(input.email);
    const role = input.role || 'guest';
    if (role !== 'guest' && role !== 'restaurant') throw badRequest('invalid_role');
    const first = (input.first_name ?? '').trim();
    const last = (input.last_name ?? '').trim();
    if (first.length > NAME_MAX || last.length > NAME_MAX) throw badRequest('name_too_long');
    // A venue owner signs contracts and gets moderation mail: a real name is required.
    if (role === 'restaurant' && (!first || !last)) throw badRequest('name_required');
    if (Buffer.byteLength(input.password, 'utf8') > PASSWORD_MAX_BYTES) throw badRequest('password_too_long');
    // The placeholder domain belongs to Telegram / Apple accounts: nobody may take one of their addresses.
    if (!hasRealEmail(email)) throw badRequest('invalid_email');
    if (await this.repo.emailTaken(email)) throw conflict('email_taken');
    const now = this.now();
    let user: UserRecord;
    try {
      user = await this.repo.insert({
        id: randomUUID(),
        email,
        passwordHash: await bcrypt.hash(input.password, BCRYPT_COST),
        firstName: first,
        lastName: last,
        displayName: `${first} ${last}`.trim() || email,
        locale: input.locale || 'ru',
        role,
        ...(input.terms_accepted ? { termsAcceptedAt: now, termsVersion: input.terms_version ?? '' } : {}),
        createdAt: now,
        updatedAt: now,
      });
    } catch (error) {
      // Two sign-ups racing for one address: the unique index decides.
      if (pgCode(error) === '23505') throw conflict('email_taken');
      throw error;
    }
    // An owner confirms the address before sending the venue for review (BACKEND_TASKS №16).
    if (role === 'restaurant') await this.mailLink(user, 'email_verification');
    return this.session(user);
  }

  /**
   * Password sign-in. Wrong passwords are counted per address: after 5 from one IP (or 20
   * overall) in 15 minutes the answer is 429 too_many_attempts with Retry-After, even for the
   * right password, until the oldest failure leaves the window.
   */
  async login(rawEmail: string, password: string, ip = '') {
    const email = normalizeEmail(rawEmail);
    const now = this.clock.now().getTime();
    const since = new Date(now - LOGIN_WINDOW_MS).toISOString();
    const failures = await this.repo.failures(email, ip, since);
    const lockedFrom = failures.fromIp >= LOGIN_MAX_PER_IP ? failures.oldestFromIp : failures.total >= LOGIN_MAX_TOTAL ? failures.oldest : undefined;
    if (lockedFrom) throw tooManyRequests('too_many_attempts', (dbMillis(lockedFrom) + LOGIN_WINDOW_MS - now) / 1000);
    const user = await this.repo.byEmail(email);
    if (!user || !user.passwordHash || !(await bcrypt.compare(password, user.passwordHash))) {
      await this.repo.addFailure(email, ip, new Date(now).toISOString(), new Date(now - 24 * 3600_000).toISOString());
      throw unauthorized('invalid_credentials');
    }
    // Only after the right password, so the answer does not tell who is blocked.
    if (user.blockedAt) throw forbidden('account_blocked');
    if (failures.total) await this.repo.clearFailures(email);
    return this.session(user);
  }

  /** Sign-in options for the site and the app (which buttons to show). */
  async providers() {
    return {
      google: { enabled: this.google.enabled, client_id: this.google.webClientId },
      apple: { enabled: this.apple.enabled, client_id: this.apple.enabled ? this.apple.webClientId : '' },
      telegram: {
        enabled: this.telegram.enabled,
        bot_username: this.telegram.enabled ? this.telegram.username : '',
        bot_id: this.telegram.enabled ? this.telegram.botId : '',
      },
      demo_login: await this.demoLogin(),
    };
  }

  /**
   * Whether the site shows the demo sign-in buttons: DEMO_LOGIN=true/false, or auto (default):
   * shown when the seed's demo accounts exist in this database, whatever APP_ENV is (the owner keeps
   * them on the live site). Cached a minute.
   */
  private async demoLogin(): Promise<boolean> {
    const setting = this.config.get('DEMO_LOGIN', { infer: true });
    if (setting !== 'auto') return setting === 'true';
    const now = Date.now();
    if (!this.demoCache || now - this.demoCache.at > 60_000) this.demoCache = { at: now, value: await this.repo.demoAccountsPresent(DEMO_EMAILS) };
    return this.demoCache.value;
  }

  // ── One-time links: password reset (№13) and email verification (№16) ─────

  /** Creates a link and emails it; false when one was sent less than a minute ago. */
  private async mailLink(user: UserRecord, purpose: TokenPurpose): Promise<boolean> {
    const now = this.clock.now();
    const last = await this.repo.lastTokenAt(user.id, purpose);
    if (last && now.getTime() - dbMillis(last) < RESEND_GAP_MS) return false;
    const token = randomBytes(32).toString('base64url');
    const ttl = purpose === 'password_reset' ? RESET_TTL_MS : VERIFY_TTL_MS;
    await this.repo.createToken({
      userId: user.id,
      purpose,
      tokenHash: sha256(token),
      email: normalizeEmail(user.email),
      expiresAt: new Date(now.getTime() + ttl).toISOString(),
      createdAt: now.toISOString(),
    });
    const site = this.config.get('PUBLIC_SITE_URL', { infer: true });
    const name = user.firstName || user.displayName;
    const content =
      purpose === 'password_reset'
        ? passwordResetMail(user.locale, name, siteLink(site, '/reset-password', token))
        : verificationMail(user.locale, name, siteLink(site, '/auth/verify-email', token));
    const receipt = await this.mailer.send({ to: user.email, ...content, kind: purpose, userId: user.id, sensitive: true });
    if (receipt.status === 'FAILED') this.logger.warn(`${purpose} mail to user ${user.id} was not delivered`);
    return true;
  }

  /**
   * "Forgot password": emails a reset link valid for an hour. Always answers ok, so the
   * answer does not tell which addresses have an account.
   */
  async forgotPassword(rawEmail: string) {
    const user = await this.repo.byEmail(normalizeEmail(rawEmail));
    if (user && !user.deletedAt && !user.blockedAt && hasRealEmail(user.email)) await this.mailLink(user, 'password_reset');
    return { status: 'ok' };
  }

  /** The link's row when it can still be used; otherwise 400 token_invalid / token_used / token_expired. */
  private async usableToken(token: string, purpose: TokenPurpose) {
    const row = await this.repo.tokenByHash(sha256(token));
    if (!row || row.purpose !== purpose) throw badRequest('token_invalid');
    if (row.usedAt) throw badRequest('token_used');
    if (dbMillis(row.expiresAt) <= this.clock.now().getTime()) throw badRequest('token_expired');
    const user = await this.repo.byId(row.userId);
    if (!user || user.deletedAt) throw badRequest('token_invalid');
    return { row, user };
  }

  /**
   * Sets a new password from a reset link and signs the person in. Every older session
   * ends (tokens issued before now are refused), and the address counts as verified: the
   * link reached it.
   */
  async resetPassword(token: string, newPassword: string) {
    if (Buffer.byteLength(newPassword, 'utf8') > PASSWORD_MAX_BYTES) throw badRequest('password_too_long');
    const { row, user } = await this.usableToken(token, 'password_reset');
    if (user.blockedAt) throw forbidden('account_blocked');
    const now = this.now();
    const hash = await bcrypt.hash(newPassword, BCRYPT_COST);
    const updated = await this.repo.transaction(async (tx) => {
      if (!(await this.repo.useToken(tx, row.id, now))) throw badRequest('token_used');
      return this.repo.updateIn(tx, user.id, {
        passwordHash: hash,
        sessionsRevokedAt: now,
        ...(!user.emailVerifiedAt && sameEmail(row.email, user.email) ? { emailVerifiedAt: now } : {}),
        updatedAt: now,
      });
    });
    await this.repo.clearFailures(normalizeEmail(user.email));
    return this.session(updated);
  }

  /** Emails a verification link (24 hours) to the signed-in user's address. */
  async sendVerification(userId: string) {
    const user = await this.repo.byId(userId);
    if (!user || user.deletedAt) throw notFound('user_not_found');
    if (user.emailVerifiedAt) return { status: 'already_verified', email: user.email };
    // Signed up with Telegram (or Apple without an email): set an address first.
    if (!hasRealEmail(user.email)) throw badRequest('email_missing');
    if (!(await this.mailLink(user, 'email_verification'))) throw tooManyRequests('too_many_attempts', RESEND_GAP_MS / 1000);
    return { status: 'sent', email: user.email };
  }

  /** Confirms the address from the emailed link; void once the account's email changed. */
  async verifyEmail(token: string) {
    const { row, user } = await this.usableToken(token, 'email_verification');
    if (!sameEmail(row.email, user.email)) throw badRequest('token_invalid');
    const now = this.now();
    await this.repo.transaction(async (tx) => {
      if (!(await this.repo.useToken(tx, row.id, now))) throw badRequest('token_used');
      if (!user.emailVerifiedAt) await this.repo.updateIn(tx, user.id, { emailVerifiedAt: now, updatedAt: now });
    });
    return { status: 'verified', email: user.email };
  }

  /** Whether owners must confirm their email before sending a venue to review (№16). */
  get emailVerificationRequired(): boolean {
    const setting = this.config.get('REQUIRE_EMAIL_VERIFICATION', { infer: true });
    if (setting !== undefined) return setting;
    // In production without SMTP no link can reach the owner: do not lock them out.
    return this.config.get('APP_ENV', { infer: true }) !== 'production' || this.mailer.transport !== 'outbox';
  }

  /** 403 email_not_verified when the owner still has to open the verification link (№16). */
  async assertEmailVerified(userId: string): Promise<void> {
    if (!this.emailVerificationRequired) return;
    const user = await this.repo.byId(userId);
    if (!user?.emailVerifiedAt) throw forbidden('email_not_verified');
  }

  // ── Admin console: platform role and block (№74) ───────────────────────────

  /**
   * Changes a person's platform role and/or blocks them. Never removes the last active
   * admin, never acts on the admin's own account, and records each change in the platform
   * journal in the same transaction.
   */
  async adminUpdatePerson(actorId: string, targetId: string, patch: AdminPersonPatch) {
    if (patch.role !== undefined && !(PLATFORM_ROLES as readonly string[]).includes(patch.role)) throw badRequest('invalid_role');
    const now = this.now();
    const updated = await this.repo.transaction(async (tx) => {
      const { target, otherAdmins } = await this.repo.lockAdmins(tx, targetId);
      if (!target) throw notFound('user_not_found');
      if (target.deletedAt) throw conflict('user_deleted');
      const roleChange = patch.role !== undefined && patch.role !== target.role ? patch.role : undefined;
      const blockChange = patch.blocked !== undefined && patch.blocked !== Boolean(target.blockedAt) ? patch.blocked : undefined;
      if (roleChange === undefined && blockChange === undefined) return target;
      if (target.id === actorId) throw conflict('cannot_change_self');
      const losesAdmin = target.role === 'admin' && !target.blockedAt && (roleChange !== undefined || blockChange === true);
      if (losesAdmin && otherAdmins === 0) throw conflict('last_admin');
      const row = await this.repo.updateIn(tx, target.id, {
        ...(roleChange !== undefined ? { role: roleChange } : {}),
        ...(blockChange !== undefined ? { blockedAt: blockChange ? now : null } : {}),
        updatedAt: now,
      });
      const base = { actorId, target: { type: 'user', id: target.id }, note: patch.note ?? '' };
      if (roleChange !== undefined) await this.audit.record({ ...base, action: 'user.role_changed', before: { role: target.role }, after: { role: roleChange } }, tx);
      if (blockChange !== undefined)
        await this.audit.record({ ...base, action: blockChange ? 'user.blocked' : 'user.unblocked', before: { blocked: !blockChange }, after: { blocked: blockChange } }, tx);
      return row;
    });
    return { person: presentAdminPerson(updated) };
  }

  /**
   * Sign in (or sign up) with a Google ID token. The Google account is found by its
   * `sub`; a first sign-in creates a guest (or restaurant) account without a password,
   * only for an address Google verified. An existing password account with that address
   * is never handed over (account pre-hijacking): 409 link_required — sign in with the
   * password and connect Google in the profile.
   */
  async signInWithGoogle(input: GoogleSignInInput) {
    const google = await this.google.verify(input.credential, input.nonce);
    const account: ProviderAccount = { provider: 'google', ...google, firstName: google.givenName, lastName: google.familyName };
    const linked = await this.repo.byIdentity('google', google.subject);
    if (linked) return this.providerSession(linked, 'google');
    if (!google.email || !google.emailVerified) throw forbidden('google_email_unverified');
    return this.signUpWith(account, input);
  }

  /**
   * Sign in (or sign up) with a Sign in with Apple identity token, found by its `sub`.
   * The email may be missing or a private relay address: a verified one goes on the new
   * account (409 link_required when an account already has it, as with Google); otherwise
   * the account has no email until the person adds one. The name comes from the site,
   * only on the first sign-in.
   */
  async signInWithApple(input: AppleSignInInput) {
    if (!this.apple.enabled) throw unavailable('apple_signin_disabled');
    const apple = await this.apple.verify(input.credential, input.nonce);
    const linked = await this.repo.byIdentity('apple', apple.subject);
    if (linked) return this.providerSession(linked, 'apple');
    const name = (v?: string) => (v ?? '').trim().slice(0, NAME_MAX);
    return this.signUpWith({ provider: 'apple', ...apple, firstName: name(input.first_name), lastName: name(input.last_name) }, input);
  }

  /**
   * Sign in (or sign up) with the Telegram Login Widget, found by the Telegram user id.
   * Telegram shares no email: a new account has none until the person adds one.
   */
  async signInWithTelegram(input: TelegramSignInInput) {
    if (!this.telegram.enabled) throw unavailable('telegram_signin_disabled');
    const tg = this.telegram.verify(input.auth_data, this.clock.now().getTime());
    const linked = await this.repo.byIdentity('telegram', tg.subject);
    if (linked) return this.providerSession(linked, 'telegram');
    const name = (v: string) => v.slice(0, NAME_MAX);
    return this.signUpWith(
      { provider: 'telegram', subject: tg.subject, email: '', emailVerified: false, firstName: name(tg.firstName), lastName: name(tg.lastName), nickname: tg.username },
      input,
    );
  }

  /**
   * A first sign-in with a provider: a new account without a password, linked to the
   * provider's account. Only a verified address goes on it; never an existing account's
   * (409 link_required). Without one, the account gets a placeholder that is never mailed.
   */
  private async signUpWith(account: ProviderAccount, input: SignUpChoices) {
    const role = input.role || 'guest';
    if (role !== 'guest' && role !== 'restaurant') throw badRequest('invalid_role');
    const verified = Boolean(account.email) && account.emailVerified;
    const email = verified ? normalizeEmail(account.email) : placeholderEmail(account.provider, account.subject);
    const now = this.now();
    const created = await this.repo.createWithIdentity(
      {
        id: randomUUID(),
        email,
        passwordHash: '',
        firstName: account.firstName,
        lastName: account.lastName,
        displayName: `${account.firstName} ${account.lastName}`.trim() || account.nickname || (verified ? email : ''),
        locale: ['ru', 'en', 'ro'].includes(input.locale ?? '') ? input.locale! : 'ru',
        role,
        // Only addresses the provider verified count as verified.
        ...(verified ? { emailVerifiedAt: now } : {}),
        ...(input.terms_accepted ? { termsAcceptedAt: now, termsVersion: input.terms_version ?? '' } : {}),
        createdAt: now,
        updatedAt: now,
      },
      { provider: account.provider, subject: account.subject, email: account.email },
    );
    if (created) return { ...(await this.session(created, account.provider)), created: true };
    // The address is taken: a concurrent first sign-in with this provider account may have
    // just created the user, and then it is this one.
    const raced = await this.repo.byIdentity(account.provider, account.subject);
    if (raced) return this.providerSession(raced, account.provider);
    throw conflict('link_required');
  }

  private async providerSession(user: UserRecord, provider: ProviderAccount['provider']) {
    if (user.deletedAt) throw unauthorized('invalid_credentials');
    if (user.blockedAt) throw forbidden('account_blocked');
    return { ...(await this.session(user, provider)), created: false };
  }

  async identities(userId: string) {
    return { identities: (await this.repo.identities(userId)).map((i) => ({ provider: i.provider, email: i.email, created_at: formatDbTime(i.createdAt) })) };
  }

  /** Connects a Google account to a signed-in user; a password account confirms its password. */
  async connectGoogle(userId: string, credential: string, password: string | undefined, nonce?: string) {
    const user = await this.user(userId);
    if (user.passwordHash) {
      if (!password) throw badRequest('password_required');
      if (!(await bcrypt.compare(password, user.passwordHash))) throw forbidden('wrong_password');
    }
    const google: GoogleAccount = await this.google.verify(credential, nonce);
    if (await this.repo.link(userId, { provider: 'google', subject: google.subject, email: google.email }, this.now())) return this.identities(userId);
    const owner = await this.repo.identityOwner('google', google.subject);
    if (owner === userId) return this.identities(userId);
    throw conflict(owner ? 'google_linked_elsewhere' : 'google_already_connected');
  }

  async disconnectGoogle(userId: string) {
    if (await this.repo.unlink(userId, 'google')) return this.identities(userId);
    const linked = (await this.repo.identities(userId)).some((i) => i.provider === 'google');
    if (!linked) throw notFound('google_not_connected');
    // Google is the only way in: set a password first.
    throw conflict('password_required_first');
  }

  /** For the auth guard: role, whether the account was erased or blocked, and when sessions were revoked. */
  async status(userId: string) {
    const user = await this.repo.byId(userId);
    return (
      user && {
        role: user.role,
        deleted: Boolean(user.deletedAt),
        blocked: Boolean(user.blockedAt),
        ...(user.sessionsRevokedAt ? { sessionsRevokedAt: dbMillis(user.sessionsRevokedAt) } : {}),
      }
    );
  }

  async user(userId: string): Promise<UserRecord> {
    const user = await this.repo.byId(userId);
    if (!user) throw notFound('user_not_found');
    return user;
  }

  /** No-shows and late cancellations of a guest over the last 180 days (BACKEND_TASKS №41). */
  reliabilityCounts(userId: string): Promise<{ noShows: number; lateCancels: number }> {
    return this.repo.reliability(userId);
  }

  /** The profile, with how reliable the guest has been (BACKEND_TASKS №41: no-shows and late cancellations, 180 days). */
  async me(userId: string) {
    const [user, reliability] = await Promise.all([this.user(userId), this.reliabilityCounts(userId)]);
    return {
      ...presentUser(user),
      reliability: { no_shows: reliability.noShows, late_cancellations: reliability.lateCancels, warning: reliability.noShows >= NO_SHOW_WARNING },
    };
  }

  async updateProfile(userId: string, p: ProfilePatch) {
    const user = await this.repo.update(userId, {
      ...(p.first_name !== undefined ? { firstName: p.first_name } : {}),
      ...(p.last_name !== undefined ? { lastName: p.last_name } : {}),
      ...(p.display_name !== undefined ? { displayName: p.display_name } : {}),
      ...(p.phone !== undefined ? { phone: p.phone } : {}),
      ...(p.locale ? { locale: p.locale } : {}),
      ...(p.diet_preferences !== undefined ? { dietPreferences: p.diet_preferences } : {}),
      ...(p.favorite_venues !== undefined ? { favoriteVenues: p.favorite_venues } : {}),
      updatedAt: this.now(),
    });
    if (!user) throw notFound('user_not_found');
    return presentUser(user);
  }

  async updateEmail(userId: string, raw: string) {
    const email = normalizeEmail(raw);
    if (!EMAIL.test(email) || email.length > 254 || !hasRealEmail(email)) throw badRequest('invalid_email');
    if (await this.repo.emailTaken(email, userId)) throw conflict('email_taken');
    const before = await this.user(userId);
    const changed = !sameEmail(before.email, email);
    // A new address is not verified until its own link is opened.
    const user = await this.repo.update(userId, { email, ...(changed ? { emailVerifiedAt: null } : {}), updatedAt: this.now() });
    if (!user) throw notFound('user_not_found');
    if (changed && user.role === 'restaurant') await this.mailLink(user, 'email_verification');
    return presentUser(user);
  }

  /** Changes the password; an account created with Google sets its first one without an old one. */
  async updatePassword(userId: string, oldPassword: string | undefined, newPassword: string) {
    const user = await this.user(userId);
    if (newPassword.length < 6) throw badRequest('password_too_short');
    if (Buffer.byteLength(newPassword, 'utf8') > PASSWORD_MAX_BYTES) throw badRequest('password_too_long');
    if (user.passwordHash && !(oldPassword && (await bcrypt.compare(oldPassword, user.passwordHash)))) throw badRequest('invalid_old_password');
    await this.repo.update(userId, { passwordHash: await bcrypt.hash(newPassword, BCRYPT_COST), updatedAt: this.now() });
    return { status: 'ok' };
  }

  /**
   * GDPR deletion (DELETE /me): guests only, with their password. The row stays as an
   * anonymous stub so orders and the 18+ audit keep a stable user id; sign-in is impossible.
   */
  async deleteAccount(userId: string, password: string | undefined) {
    const user = await this.repo.byId(userId);
    if (!user || user.deletedAt) throw notFound('user_not_found');
    if (user.role !== 'guest') throw forbidden('role_not_allowed');
    // An account created with Google has no password; its session is the proof.
    if (user.passwordHash) {
      if (!password) throw badRequest('password_required');
      if (!(await bcrypt.compare(password, user.passwordHash))) throw forbidden('wrong_password');
    }

    const now = this.clock.now();
    const publish: Array<() => void> = [];
    const result = await this.repo.transaction(async (tx) => {
      const erased = await this.repo.eraseGuestData(tx, userId, now);
      for (const p of erased.preorders) {
        const staff = await this.notifications.venueStaffRecipients(p.venueId, tx);
        publish.push(await this.notifications.notify('PREORDER_CANCELLED', staff, { venueId: p.venueId, reservationId: p.reservationId, orderId: p.orderId, at: p.reservedFor }, tx));
      }
      await this.repo.anonymize(tx, userId, deletedEmail(userId), now.toISOString());
      return erased;
    });
    for (const p of publish) p();
    await this.media.delete(user.avatarKey);
    return { deleted: true, cancelled_reservations: result.cancelled };
  }

  /** New profile photo: 512×512 JPEG, previous one removed from storage. */
  async setAvatar(userId: string, data: Uint8Array) {
    const user = await this.repo.byId(userId);
    if (!user || user.deletedAt) throw notFound('user_not_found');
    const jpeg = await squareJpeg(data);
    const key = `avatars/${userId}/${randomUUID()}.jpg`;
    const url = await this.media.put(key, 'image/jpeg', jpeg);
    const updated = await this.repo.update(userId, { avatarUrl: url, avatarKey: key, updatedAt: this.now() });
    if (!updated) {
      await this.media.delete(key);
      throw notFound('user_not_found');
    }
    await this.media.delete(user.avatarKey);
    return presentUser(updated);
  }

  async deleteAvatar(userId: string) {
    const user = await this.repo.byId(userId);
    if (!user || user.deletedAt) throw notFound('user_not_found');
    const updated = await this.repo.update(userId, { avatarUrl: '', avatarKey: '', updatedAt: this.now() });
    await this.media.delete(user.avatarKey);
    return presentUser(updated!);
  }
}
