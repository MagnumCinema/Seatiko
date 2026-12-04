import { Body, Controller, Delete, Get, HttpCode, Ip, Patch, Post, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { memoryStorage } from 'multer';
import { z } from 'zod';
import { type AuthUser, CurrentUser, Public } from '../../core/auth/auth.decorators.js';
import { badRequest, DomainError } from '../../core/errors/domain-error.js';
import { MAX_IMAGE_BYTES } from '../../integrations/storage/image.js';
import { AccountsService, NAME_MAX, PASSWORD_MAX_BYTES } from './accounts.service.js';

/** Emails arrive trimmed and lower-cased; at most 254 characters (RFC 5321). */
const email = z.preprocess((v) => (typeof v === 'string' ? v.trim().toLowerCase() : v), z.email().max(254));
const name = z.string().trim().max(NAME_MAX, 'name_too_long').optional();
/** 6+ characters (400 invalid_body as before), at most 72 bytes: bcrypt would cut the rest. */
const newPassword = z
  .string()
  .min(6)
  .max(256, 'password_too_long')
  .refine((p) => Buffer.byteLength(p, 'utf8') <= PASSWORD_MAX_BYTES, 'password_too_long');
/** The site sends terms_accepted: true from the forms that show the terms; the version is the documents' date. */
const terms = { terms_accepted: z.boolean().optional(), terms_version: z.string().trim().max(32).optional() };
const registerBody = z.object({
  email,
  password: newPassword,
  first_name: name,
  last_name: name,
  locale: z.string().max(8).optional(),
  role: z.string().optional(),
  ...terms,
});
const loginBody = z.object({ email, password: z.string().min(1).max(256) });
const forgotBody = z.object({ email });
/** A link token is 43 base64url characters. */
const linkToken = z.string('token_invalid').min(1, 'token_invalid').max(128, 'token_invalid');
const resetBody = z.object({ token: linkToken, new_password: newPassword });
const verifyBody = z.object({ token: linkToken });
const profileBody = z.object({
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  display_name: z.string().optional(),
  phone: z.string().optional(),
  locale: z.string().optional(),
  diet_preferences: z.array(z.string()).optional(),
  favorite_venues: z.array(z.string()).optional(),
});
const emailBody = z.object({ email: z.string('invalid_email').min(1, 'invalid_email') }, 'invalid_email');
// old_password: not for an account created with Google that sets its first password.
const passwordBody = z.object({ old_password: z.string().max(256).optional(), new_password: newPassword });
// password: required for accounts that have one (checked by the service).
const deleteBody = z.object({ password: z.string('password_required').optional() }, 'password_required');
// A Google ID token as Google's sign-in libraries hand it over (a signed JWT, ~1 KB).
const credential = z.string().min(1).max(4096);
// nonce: the one the site put in this sign-in's request to Google; the token must carry it.
const nonce = z.string().min(16).max(128).optional();
const googleBody = z.object({ credential, nonce, role: z.string().optional(), locale: z.string().optional(), ...terms });
const connectGoogleBody = z.object({ credential, nonce, password: z.string().max(128).optional() });
// Sign in with Apple: its identity token, the nonce of this sign-in, and the name Apple hands
// the site only on the first sign-in.
const appleBody = z.object({ credential, nonce, first_name: name, last_name: name, role: z.string().optional(), locale: z.string().optional(), ...terms });
// The Telegram Login Widget's fields as received (id, first_name, last_name, username,
// photo_url, auth_date, hash); every one is signed, so none is dropped or renamed.
const telegramAuthData = z
  .record(z.string().regex(/^[a-z][a-z0-9_]{0,31}$/), z.union([z.string().max(1024), z.number()]))
  .refine((d) => Object.keys(d).length <= 16, 'invalid_telegram_auth');
const telegramBody = z.object({ auth_data: telegramAuthData, role: z.string().optional(), locale: z.string().optional(), ...terms });

/** Sign-in limit per client address, as the Go API (40 per minute). */
const AUTH_LIMIT = { default: { limit: 40, ttl: 60_000 } };
/**
 * Routes that check the current password or change how the account signs in: without a limit a
 * stolen token could guess the password (and each bcrypt check costs ~70 ms of CPU).
 */
const ACCOUNT_SECURITY_LIMIT = { default: { limit: 10, ttl: 15 * 60_000 } };
/** Routes that send an email: 10 per 15 minutes per client address (each account also waits a minute between links). */
const LINK_LIMIT = { default: { limit: 10, ttl: 15 * 60_000 } };

@Controller('api/v1')
export class AccountsController {
  constructor(private readonly accounts: AccountsService) {}

  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('auth/register')
  register(@Body({ schema: registerBody }) body: z.infer<typeof registerBody>) {
    return this.accounts.register(body);
  }

  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('auth/login')
  @HttpCode(200)
  login(@Body({ schema: loginBody }) body: z.infer<typeof loginBody>, @Ip() ip: string) {
    return this.accounts.login(body.email, body.password, ip);
  }

  /** Emails a reset link (1 hour) when the address has an account; always 200, so it reveals nothing. */
  @Public()
  @Throttle(LINK_LIMIT)
  @Post('auth/forgot-password')
  @HttpCode(200)
  forgotPassword(@Body({ schema: forgotBody }) body: z.infer<typeof forgotBody>) {
    return this.accounts.forgotPassword(body.email);
  }

  /** New password from the emailed link; signs in (answers like /auth/login) and ends older sessions. */
  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('auth/reset-password')
  @HttpCode(200)
  resetPassword(@Body({ schema: resetBody }) body: z.infer<typeof resetBody>) {
    return this.accounts.resetPassword(body.token, body.new_password);
  }

  /** Emails the signed-in user a link that confirms their address (24 hours). */
  @Throttle(LINK_LIMIT)
  @Post('auth/send-verification')
  @HttpCode(200)
  sendVerification(@CurrentUser() user: AuthUser) {
    return this.accounts.sendVerification(user.id);
  }

  /** Confirms the address from the emailed link; works without signing in (another device). */
  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('auth/verify-email')
  @HttpCode(200)
  verifyEmail(@Body({ schema: verifyBody }) body: z.infer<typeof verifyBody>) {
    return this.accounts.verifyEmail(body.token);
  }

  /** Which sign-in buttons the site and the app show (Google and Apple client IDs, Telegram bot). */
  @Public()
  @Get('auth/providers')
  providers() {
    return this.accounts.providers();
  }

  /** Sign in or sign up with a Google ID token; answers like /auth/login (+ created). */
  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('auth/google')
  @HttpCode(200)
  google(@Body({ schema: googleBody }) body: z.infer<typeof googleBody>) {
    return this.accounts.signInWithGoogle(body);
  }

  /** Sign in or sign up with a Sign in with Apple identity token; answers like /auth/google. */
  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('auth/apple')
  @HttpCode(200)
  apple(@Body({ schema: appleBody }) body: z.infer<typeof appleBody>) {
    return this.accounts.signInWithApple(body);
  }

  /** Sign in or sign up with the Telegram Login Widget's signed data; answers like /auth/google. */
  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('auth/telegram')
  @HttpCode(200)
  telegram(@Body({ schema: telegramBody }) body: z.infer<typeof telegramBody>) {
    return this.accounts.signInWithTelegram(body);
  }

  @Get('me/identities')
  identities(@CurrentUser() user: AuthUser) {
    return this.accounts.identities(user.id);
  }

  /** It checks a password, so it is limited like sign-in. */
  @Throttle({ default: { limit: 10, ttl: 15 * 60_000 } })
  @Post('me/identities/google')
  @HttpCode(200)
  connectGoogle(@CurrentUser() user: AuthUser, @Body({ schema: connectGoogleBody }) body: z.infer<typeof connectGoogleBody>) {
    return this.accounts.connectGoogle(user.id, body.credential, body.password, body.nonce);
  }

  @Delete('me/identities/google')
  disconnectGoogle(@CurrentUser() user: AuthUser) {
    return this.accounts.disconnectGoogle(user.id);
  }

  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    return { user: await this.accounts.me(user.id) };
  }

  /** Guests cannot grant themselves 18+: unknown fields are ignored. */
  @Patch('me')
  async update(@CurrentUser() user: AuthUser, @Body({ schema: profileBody }) body: z.infer<typeof profileBody>) {
    return { user: await this.accounts.updateProfile(user.id, body) };
  }

  @Throttle(ACCOUNT_SECURITY_LIMIT)
  @Patch('me/email')
  async email(@CurrentUser() user: AuthUser, @Body({ schema: emailBody }) body: z.infer<typeof emailBody>) {
    return { user: await this.accounts.updateEmail(user.id, body.email) };
  }

  @Throttle(ACCOUNT_SECURITY_LIMIT)
  @Patch('me/password')
  password(@CurrentUser() user: AuthUser, @Body({ schema: passwordBody }) body: z.infer<typeof passwordBody>) {
    return this.accounts.updatePassword(user.id, body.old_password, body.new_password);
  }

  /** GDPR: anonymises the guest account; needs the current password. */
  @Throttle(ACCOUNT_SECURITY_LIMIT)
  @Delete('me')
  remove(@CurrentUser() user: AuthUser, @Body({ schema: deleteBody }) body: z.infer<typeof deleteBody>) {
    return this.accounts.deleteAccount(user.id, body.password);
  }

  /** Multipart field "file" (or "avatar"): JPEG, PNG or WebP up to 5 MB, stored as a 512×512 JPEG. */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('me/avatar')
  @HttpCode(200)
  @UseInterceptors(
    FileFieldsInterceptor([{ name: 'file', maxCount: 1 }, { name: 'avatar', maxCount: 1 }], {
      storage: memoryStorage(),
      limits: { fileSize: 2 * MAX_IMAGE_BYTES, files: 1 },
    }),
  )
  async avatar(@CurrentUser() user: AuthUser, @UploadedFiles() files?: { file?: Express.Multer.File[]; avatar?: Express.Multer.File[] }) {
    const file = files?.file?.[0] ?? files?.avatar?.[0];
    if (!file) throw badRequest('file_required');
    if (file.size > MAX_IMAGE_BYTES) throw new DomainError('file_too_large', 413);
    return { user: await this.accounts.setAvatar(user.id, new Uint8Array(file.buffer)) };
  }

  @Delete('me/avatar')
  async deleteAvatar(@CurrentUser() user: AuthUser) {
    return { user: await this.accounts.deleteAvatar(user.id) };
  }
}
