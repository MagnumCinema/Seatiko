import { listenAddress, validateEnv } from './env.schema.js';

const base = { JWT_SECRET: 'x'.repeat(32), DATABASE_URL: 'postgres://u:p@localhost:5432/seatiko' };

describe('env', () => {
  it('applies defaults and coerces values', () => {
    const env = validateEnv({ ...base, S3_PATH_STYLE: 'false', TWENTY_SYNC_INTERVAL_SECONDS: '30' });
    expect(env).toMatchObject({ APP_ENV: 'development', ADDR: ':8080', S3_PATH_STYLE: false, TWENTY_SYNC_INTERVAL_SECONDS: 30, GROQ_MODEL: 'openai/gpt-oss-120b' });
  });

  it('fails with a readable list of problems', () => {
    expect(() => validateEnv({ JWT_SECRET: 'short' })).toThrow(/JWT_SECRET[\s\S]*DATABASE_URL/);
  });

  it('mail: outbox by default, smtp needs SMTP_URL', () => {
    expect(validateEnv(base)).toMatchObject({ MAIL_TRANSPORT: 'outbox', MAIL_FROM: 'Seatiko <no-reply@seatiko.md>', PUBLIC_SITE_URL: 'http://localhost' });
    expect(() => validateEnv({ ...base, MAIL_TRANSPORT: 'smtp' })).toThrow(/SMTP_URL/);
    expect(validateEnv({ ...base, MAIL_TRANSPORT: 'smtp', SMTP_URL: 'smtps://u:p@smtp.example.md:465' }).MAIL_TRANSPORT).toBe('smtp');
  });

  it('sms and push: outbox by default, real transports need their settings', () => {
    expect(validateEnv(base)).toMatchObject({ SMS_TRANSPORT: 'outbox', SMS_FROM: 'Seatiko', PUSH_TRANSPORT: 'outbox' });
    expect(() => validateEnv({ ...base, SMS_TRANSPORT: 'http' })).toThrow(/SMS_HTTP_URL/);
    expect(validateEnv({ ...base, SMS_TRANSPORT: 'http', SMS_HTTP_URL: 'https://sms.example.md/send' }).SMS_TRANSPORT).toBe('http');
    expect(() => validateEnv({ ...base, PUSH_TRANSPORT: 'webpush', WEB_PUSH_PUBLIC_KEY: 'pub' })).toThrow(/WEB_PUSH_PRIVATE_KEY/);
    expect(validateEnv({ ...base, PUSH_TRANSPORT: 'webpush', WEB_PUSH_PUBLIC_KEY: 'pub', WEB_PUSH_PRIVATE_KEY: 'priv' }).PUSH_TRANSPORT).toBe('webpush');
  });

  it('reads Go style ADDR, PORT wins', () => {
    expect(listenAddress({ ADDR: ':8080' })).toEqual({ host: undefined, port: 8080 });
    expect(listenAddress({ ADDR: '127.0.0.1:18090' })).toEqual({ host: '127.0.0.1', port: 18090 });
    expect(listenAddress({ ADDR: ':8080', PORT: 3000 })).toEqual({ port: 3000 });
  });

  it('falls back to POSTGRES_URL and parses SEED_DEMO_ON_EMPTY_DB', () => {
    const env = validateEnv({
      JWT_SECRET: 'x'.repeat(32),
      POSTGRES_URL: 'postgres://u:p@ep-demo.neon.tech/neondb?sslmode=require',
      SEED_DEMO_ON_EMPTY_DB: 'true',
    });
    expect(env.DATABASE_URL).toBe('postgres://u:p@ep-demo.neon.tech/neondb?sslmode=require');
    expect(env.SEED_DEMO_ON_EMPTY_DB).toBe(true);
  });

  it('accepts optional DATABASE_URL_UNPOOLED for session locks', () => {
    expect(validateEnv(base).DATABASE_URL_UNPOOLED).toBeUndefined();
    const env = validateEnv({
      ...base,
      DATABASE_URL_UNPOOLED: 'postgres://u:p@ep-demo.neon.tech/neondb?sslmode=require',
    });
    expect(env.DATABASE_URL_UNPOOLED).toBe('postgres://u:p@ep-demo.neon.tech/neondb?sslmode=require');
  });

  it('production refuses the public example JWT secret and the demo seed', () => {
    const prod = { ...base, APP_ENV: 'production' };
    expect(() => validateEnv({ ...prod, JWT_SECRET: 'dev-seatiko-change-me' })).toThrow(/JWT_SECRET: JWT_SECRET is the public example value/);
    expect(() => validateEnv({ ...prod, SEED_DEMO_ON_EMPTY_DB: 'true' })).toThrow(/SEED_DEMO_ON_EMPTY_DB/);
    expect(validateEnv(prod).APP_ENV).toBe('production');
    // Development keeps working with the docker-compose defaults.
    expect(validateEnv({ ...base, JWT_SECRET: 'dev-seatiko-change-me', SEED_DEMO_ON_EMPTY_DB: 'true' }).SEED_DEMO_ON_EMPTY_DB).toBe(true);
  });

  it('caps notification streams only when SSE_MAX_STREAM_SECONDS is set', () => {
    expect(validateEnv(base).SSE_MAX_STREAM_SECONDS).toBe(process.env.VERCEL ? 240 : 0);
    expect(validateEnv({ ...base, SSE_MAX_STREAM_SECONDS: '55' }).SSE_MAX_STREAM_SECONDS).toBe(55);
  });
});
