// Verifies what the Telegram Login Widget hands the site: Telegram signs the fields with
// HMAC-SHA256 under a key derived from our bot token (core.telegram.org/widgets/login),
// so only Telegram (and we) can produce the hash. Telegram shares no email.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema.js';
import { unauthorized, unavailable } from '../../core/errors/domain-error.js';

/** The widget's fields as the site received them: id, first_name, …, auth_date, hash. */
export type TelegramAuthData = Record<string, string | number>;

/** What the API takes from verified widget data. */
export type TelegramAccount = {
  /** The Telegram user id: stable, never reused. */
  subject: string;
  firstName: string;
  lastName: string;
  username: string;
};

/** A sign-in older than this is refused: a leaked widget payload cannot be replayed later. */
export const TELEGRAM_AUTH_MAX_AGE_S = 24 * 3600;
/** auth_date may be this far ahead of our clock. */
const CLOCK_SKEW_S = 5 * 60;

/**
 * The data-check-string Telegram signs: every received field but `hash`, as key=value,
 * sorted by key, joined by line feeds.
 */
export function telegramDataCheckString(data: TelegramAuthData): string {
  return Object.keys(data)
    .filter((k) => k !== 'hash')
    .sort()
    .map((k) => `${k}=${data[k]}`)
    .join('\n');
}

/** The hash Telegram computes for `data`: HMAC-SHA256 with SHA256(bot_token) as the key, hex. */
export function telegramHash(data: TelegramAuthData, botToken: string): string {
  const secret = createHash('sha256').update(botToken).digest();
  return createHmac('sha256', secret).update(telegramDataCheckString(data)).digest('hex');
}

@Injectable()
export class TelegramLoginVerifier {
  private readonly botToken: string;
  private readonly botUsername: string;

  constructor(config: ConfigService<Env, true>) {
    this.botToken = config.get('TELEGRAM_BOT_TOKEN', { infer: true }) ?? '';
    this.botUsername = config.get('TELEGRAM_BOT_USERNAME', { infer: true }) ?? '';
  }

  /** Whether Telegram sign-in is configured: the token checks, the username shows the widget. */
  get enabled(): boolean {
    return Boolean(this.botToken && this.botUsername);
  }

  /** The bot the site's widget asks Telegram about (without @). */
  get username(): string {
    return this.botUsername;
  }

  /**
   * The bot's numeric id: the part of the token before the colon, public (Telegram shows it
   * to every user of the bot). The site's own button opens Telegram's login window with it.
   */
  get botId(): string {
    return /^(\d+):/.exec(this.botToken)?.[1] ?? '';
  }

  /**
   * 401 invalid_telegram_auth for data Telegram did not sign for our bot, 401
   * telegram_auth_expired for a sign-in older than a day; 503 when the bot is not set.
   */
  verify(data: TelegramAuthData, nowMs = Date.now()): TelegramAccount {
    if (!this.enabled) throw unavailable('telegram_signin_disabled');
    const hash = typeof data.hash === 'string' ? data.hash : '';
    if (!/^[0-9a-f]{64}$/i.test(hash)) throw unauthorized('invalid_telegram_auth');
    const expected = Buffer.from(telegramHash(data, this.botToken), 'hex');
    // Constant time: how much of the hash matched leaks nothing.
    if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) throw unauthorized('invalid_telegram_auth');
    const id = String(data.id ?? '');
    const authDate = Number(data.auth_date);
    if (!/^[1-9]\d{0,19}$/.test(id) || !Number.isInteger(authDate)) throw unauthorized('invalid_telegram_auth');
    const ageS = nowMs / 1000 - authDate;
    if (ageS < -CLOCK_SKEW_S) throw unauthorized('invalid_telegram_auth');
    if (ageS > TELEGRAM_AUTH_MAX_AGE_S) throw unauthorized('telegram_auth_expired');
    const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    return { subject: id, firstName: text(data.first_name), lastName: text(data.last_name), username: text(data.username) };
  }
}
