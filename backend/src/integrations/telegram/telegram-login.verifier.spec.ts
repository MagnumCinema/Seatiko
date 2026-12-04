import { createHash, createHmac } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';
import type { Env } from '../../config/env.schema.js';
import { DomainError } from '../../core/errors/domain-error.js';
import { type TelegramAuthData, TelegramLoginVerifier, telegramDataCheckString, telegramHash } from './telegram-login.verifier.js';

// A made-up bot token in BotFather's format; never a real one.
const BOT_TOKEN = '123456789:TEST-not-a-real-token_abcdefghijklmn';
const NOW_MS = Date.parse('2026-12-04T12:00:00Z');
const NOW_S = NOW_MS / 1000;

/** What Telegram does: sign the fields with HMAC-SHA256 under SHA256(bot token), written out independently. */
function signed(fields: Record<string, string | number>, token = BOT_TOKEN): TelegramAuthData {
  const dcs = Object.entries(fields)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const key = createHash('sha256').update(token).digest();
  return { ...fields, hash: createHmac('sha256', key).update(dcs).digest('hex') };
}

const widget = (over: Record<string, string | number> = {}) =>
  signed({ id: 987654321, first_name: 'Ada', last_name: 'Lovelace', username: 'ada_l', photo_url: 'https://t.me/i/userpic/320/ada.jpg', auth_date: NOW_S - 60, ...over });

function verifier(env: Partial<Env> = { TELEGRAM_BOT_TOKEN: BOT_TOKEN, TELEGRAM_BOT_USERNAME: 'SeatikoBot' }): TelegramLoginVerifier {
  return new TelegramLoginVerifier({ get: (k: keyof Env) => env[k] } as unknown as ConfigService<Env, true>);
}

const code = (fn: () => unknown) => {
  try {
    fn();
    return 'ok';
  } catch (e) {
    return e instanceof DomainError ? `${e.status} ${e.code}` : String(e);
  }
};

describe('Telegram data-check-string and hash', () => {
  it('joins every field but hash as key=value, sorted by key, with line feeds', () => {
    expect(telegramDataCheckString({ username: 'ada', id: 42, auth_date: 1700000000, first_name: 'Ada', hash: 'x' })).toBe(
      'auth_date=1700000000\nfirst_name=Ada\nid=42\nusername=ada',
    );
  });

  it('computes the HMAC-SHA256 hex Telegram puts in hash', () => {
    const data = widget();
    expect(telegramHash(data, BOT_TOKEN)).toBe(data.hash);
    expect(telegramHash(data, 'another:token')).not.toBe(data.hash);
  });
});

describe('TelegramLoginVerifier', () => {
  it('accepts data Telegram signed for our bot and reads the account', () => {
    expect(verifier().verify(widget(), NOW_MS)).toEqual({ subject: '987654321', firstName: 'Ada', lastName: 'Lovelace', username: 'ada_l' });
  });

  it('accepts the minimal widget (no last name, username or photo) and ids sent as strings', () => {
    const data = signed({ id: '55', first_name: 'Bo', auth_date: String(NOW_S - 5) });
    expect(verifier().verify(data, NOW_MS)).toEqual({ subject: '55', firstName: 'Bo', lastName: '', username: '' });
  });

  it('accepts an uppercase hex hash (compared as bytes)', () => {
    const data = widget();
    expect(code(() => verifier().verify({ ...data, hash: String(data.hash).toUpperCase() }, NOW_MS))).toBe('ok');
  });

  it('refuses any tampered field', () => {
    const v = verifier();
    const data = widget();
    expect(code(() => v.verify({ ...data, id: 1 }, NOW_MS))).toBe('401 invalid_telegram_auth');
    expect(code(() => v.verify({ ...data, first_name: 'Eve' }, NOW_MS))).toBe('401 invalid_telegram_auth');
    expect(code(() => v.verify({ ...data, auth_date: NOW_S }, NOW_MS))).toBe('401 invalid_telegram_auth');
    // A field added after signing, or a signed one removed.
    expect(code(() => v.verify({ ...data, is_admin: 'true' }, NOW_MS))).toBe('401 invalid_telegram_auth');
    const { username: _dropped, ...withoutUsername } = data;
    expect(code(() => v.verify(withoutUsername, NOW_MS))).toBe('401 invalid_telegram_auth');
  });

  it('refuses a tampered, missing or malformed hash', () => {
    const v = verifier();
    const data = widget();
    const hash = String(data.hash);
    const flipped = (hash[0] === '0' ? '1' : '0') + hash.slice(1);
    expect(code(() => v.verify({ ...data, hash: flipped }, NOW_MS))).toBe('401 invalid_telegram_auth');
    expect(code(() => v.verify({ ...data, hash: hash.slice(0, 62) }, NOW_MS))).toBe('401 invalid_telegram_auth');
    expect(code(() => v.verify({ ...data, hash: `${hash}00` }, NOW_MS))).toBe('401 invalid_telegram_auth');
    expect(code(() => v.verify({ ...data, hash: 'z'.repeat(64) }, NOW_MS))).toBe('401 invalid_telegram_auth');
    const { hash: _none, ...unsigned } = data;
    expect(code(() => v.verify(unsigned, NOW_MS))).toBe('401 invalid_telegram_auth');
    expect(code(() => v.verify({ ...data, hash: 12345 }, NOW_MS))).toBe('401 invalid_telegram_auth');
  });

  it('refuses data signed for another bot (wrong audience)', () => {
    expect(code(() => verifier().verify(widget({}), NOW_MS))).toBe('ok');
    const otherBot = signed({ id: 987654321, first_name: 'Ada', auth_date: NOW_S - 60 }, '999:other-bot-token');
    expect(code(() => verifier().verify(otherBot, NOW_MS))).toBe('401 invalid_telegram_auth');
    // The token itself as the key (skipping SHA256) is not Telegram's scheme either.
    const fields = { id: 7, first_name: 'Ada', auth_date: NOW_S - 60 };
    const raw = createHmac('sha256', BOT_TOKEN).update(telegramDataCheckString(fields)).digest('hex');
    expect(code(() => verifier().verify({ ...fields, hash: raw }, NOW_MS))).toBe('401 invalid_telegram_auth');
  });

  it('refuses a sign-in older than 24 hours, accepts one just inside', () => {
    const v = verifier();
    expect(code(() => v.verify(widget({ auth_date: NOW_S - 24 * 3600 + 30 }), NOW_MS))).toBe('ok');
    expect(code(() => v.verify(widget({ auth_date: NOW_S - 24 * 3600 - 1 }), NOW_MS))).toBe('401 telegram_auth_expired');
    expect(code(() => v.verify(widget({ auth_date: NOW_S - 30 * 24 * 3600 }), NOW_MS))).toBe('401 telegram_auth_expired');
  });

  it('refuses an auth_date from the future (beyond 5 minutes of skew) or not a number', () => {
    const v = verifier();
    expect(code(() => v.verify(widget({ auth_date: NOW_S + 120 }), NOW_MS))).toBe('ok');
    expect(code(() => v.verify(widget({ auth_date: NOW_S + 3600 }), NOW_MS))).toBe('401 invalid_telegram_auth');
    expect(code(() => v.verify(widget({ auth_date: 'yesterday' }), NOW_MS))).toBe('401 invalid_telegram_auth');
    expect(code(() => v.verify(signed({ id: 1, first_name: 'A' }), NOW_MS))).toBe('401 invalid_telegram_auth');
  });

  it('refuses a signed payload whose id is not a Telegram user id', () => {
    const v = verifier();
    expect(code(() => v.verify(widget({ id: 'abc' }), NOW_MS))).toBe('401 invalid_telegram_auth');
    expect(code(() => v.verify(widget({ id: -5 }), NOW_MS))).toBe('401 invalid_telegram_auth');
    expect(code(() => v.verify(widget({ id: 0 }), NOW_MS))).toBe('401 invalid_telegram_auth');
  });

  it('is off until both the bot token and username are set', () => {
    const envs: Partial<Env>[] = [{}, { TELEGRAM_BOT_TOKEN: BOT_TOKEN }, { TELEGRAM_BOT_USERNAME: 'SeatikoBot' }, { TELEGRAM_BOT_TOKEN: '', TELEGRAM_BOT_USERNAME: '' }];
    for (const v of envs.map(verifier)) {
      expect(v.enabled).toBe(false);
      expect(code(() => v.verify(widget(), NOW_MS))).toBe('503 telegram_signin_disabled');
    }
    expect(verifier().username).toBe('SeatikoBot');
    expect(verifier().botId).toBe('123456789');
    expect(verifier({ TELEGRAM_BOT_TOKEN: 'garbage', TELEGRAM_BOT_USERNAME: 'b' }).botId).toBe('');
  });
});
