import { z } from 'zod';
import { DEFAULT_QR_SECRET } from '../core/qr/qr-token.js';

/** JWT secrets published in this repository (.env.example, docker-compose defaults): anyone can sign admin tokens with them. */
const PUBLIC_JWT_SECRETS = new Set(['dev-seatiko-change-me']);

/**
 * Environment of the API. Same variable names as the Go service, so the
 * docker-compose and .env files work for both during the migration.
 */
export const envSchema = z.object({
  APP_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** Go style listen address (":8080", "127.0.0.1:18090"); PORT wins when set. */
  ADDR: z.string().default(':8080'),
  PORT: z.coerce.number().int().positive().optional(),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
  DATABASE_URL: z.url(),
  /**
   * Direct (non-PgBouncer) Postgres URL for session advisory locks during migrate/seed.
   * On Neon/Vercel, DATABASE_URL is often the pooled endpoint where session locks are unsafe.
   */
  DATABASE_URL_UNPOOLED: z.url().optional(),
  UPLOAD_DIR: z.string().default(process.env.VERCEL ? '/tmp/uploads' : './data/uploads'),
  /** HMAC key of table QR codes; the Go API's default keeps printed codes valid. */
  QR_SECRET: z.string().default(DEFAULT_QR_SECRET),

  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_PUBLIC_URL: z.string().optional(),
  S3_PATH_STYLE: z.stringbool().default(true),

  GROQ_API_KEY: z.string().optional(),
  GROQ_MODEL: z.string().default('openai/gpt-oss-120b'),

  TWENTY_BASE_URL: z.string().optional(),
  TWENTY_PUBLIC_URL: z.string().optional(),
  TWENTY_API_KEY: z.string().optional(),
  TWENTY_WEBHOOK_SECRET: z.string().optional(),
  TWENTY_SYNC_INTERVAL_SECONDS: z.coerce.number().int().min(5).default(15),
  /** Signs the team's actions sent from the CRM app (TWENTY_PLAN T3); empty turns them off. */
  TWENTY_ACTIONS_SECRET: z.string().optional(),
  /** "crm@email=seatiko@email,…": a CRM member acting as a Seatiko admin with another email. */
  TWENTY_ACTOR_EMAILS: z.string().optional(),

  /** First administrator, created at start when no user has this email (real data, no demo accounts). */
  SEATIKO_ADMIN_EMAIL: z.string().optional(),
  SEATIKO_ADMIN_PASSWORD: z.string().min(8, 'SEATIKO_ADMIN_PASSWORD must be at least 8 characters').optional(),

  /**
   * Longest life of one notification stream (SSE), in seconds; 0 = until the client leaves.
   * On Vercel a function is killed at its max duration (300 s), so the stream ends first and
   * the browser reconnects instead of every stream ending as a runtime timeout.
   */
  SSE_MAX_STREAM_SECONDS: z.coerce.number().int().min(0).default(process.env.VERCEL ? 240 : 0),

  /**
   * Payment provider adapter (docs/PAYMENTS.md). `venue` (default): guests pay at the venue, nothing is
   * charged online, refunds and booking deposits are off. A bank adapter adds its own env vars.
   */
  PAYMENTS_PROVIDER: z.string().trim().toLowerCase().default('venue'),

  /** Apply pending database migrations when the app starts. */
  DB_MIGRATE_ON_START: z.stringbool().default(true),
  /** Seed demo-state.json automatically on startup only when the users table is empty. */
  SEED_DEMO_ON_EMPTY_DB: z.stringbool().default(false),

  /**
   * Import cafes and restaurants from open data (OSM + Overture) in the background at
   * start and on the nightly schedule. Off on Vercel (cold starts); prod uses the
   * GitHub Actions `open-places` workflow instead.
   */
  OPEN_PLACES_IMPORT: z.stringbool().default(!process.env.VERCEL),
  /**
   * City slugs to import, comma separated. Empty / `all` / `*` = every city in the
   * `cities` table (BACKEND_TASKS №58). Independent of `cities.available`.
   */
  OPEN_PLACES_CITIES: z.string().default(''),
  /** Pause between cities during import so Overpass / Overture stay within fair use. */
  OPEN_PLACES_CITY_GAP_MS: z.coerce.number().int().min(0).default(5_000),
  /** Re-import when the last successful import is older than this. */
  OPEN_PLACES_REFRESH_DAYS: z.coerce.number().int().min(1).default(7),
  OVERPASS_URLS: z
    .string()
    .default('https://overpass-api.de/api/interpreter,https://maps.mail.ru/osm/tools/overpass/api/interpreter,https://overpass.kumi.systems/api/interpreter'),
  /** Overture release (2026-11-18.0); empty = latest. */
  OVERTURE_RELEASE: z.string().optional(),
  /** Overture places below this confidence are often closed or wrong. */
  OVERTURE_MIN_CONFIDENCE: z.coerce.number().min(0).max(1).default(0.6),

  /**
   * Hand the Google Maps browser key to the site. Off by default: Google needs a
   * billing account, the free map (OpenFreeMap) is used instead.
   */
  GOOGLE_MAPS_ENABLED: z.stringbool().default(false),
  GOOGLE_CONFIG_FILE: z.string().optional(),
  GOOGLE_PLACES_API_KEY: z.string().optional(),
  GOOGLE_MAPS_BROWSER_KEY: z.string().optional(),
  GOOGLE_MAPS_MAP_ID: z.string().optional(),

  /**
   * Sign in with Google: the OAuth client IDs whose ID tokens the API accepts,
   * comma-separated, the web client first (the site's button uses it; Android asks
   * for tokens issued to it too). Empty = Google sign-in is off.
   */
  GOOGLE_CLIENT_IDS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  /**
   * Sign in with Apple: the client IDs whose identity tokens the API accepts, comma-separated,
   * the site's Services ID first (the button uses it), then app bundle IDs. Empty = Apple sign-in is off.
   */
  APPLE_CLIENT_IDS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  /**
   * Telegram Login Widget: the bot's token (from BotFather; checks the widget's signature) and
   * its username without @ (the widget shows it). Both unset = Telegram sign-in is off.
   */
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_BOT_USERNAME: z
    .string()
    .optional()
    .transform((v) => v?.trim().replace(/^@/, '')),
  /**
   * Outbound email (integrations/messaging). outbox: nothing is delivered, messages are only
   * stored in outbound_messages and shown to admins at GET /api/v1/admin/outbox (development);
   * smtp: delivered through SMTP_URL.
   */
  MAIL_TRANSPORT: z.enum(['outbox', 'smtp']).default('outbox'),
  /** smtp://user:pass@host:587 (STARTTLS) or smtps://user:pass@host:465; user and password percent-encoded. */
  SMTP_URL: z.string().optional(),
  /** Sender of every email. */
  MAIL_FROM: z.string().default('Seatiko <no-reply@seatiko.md>'),
  /** The public site, for links in messages (reset password, verify email, invites). */
  PUBLIC_SITE_URL: z.url().default('http://localhost'),

  /**
   * Demo sign-in buttons on the site (GET /auth/providers → demo_login). auto: when the seed's
   * demo accounts exist in the database, in any APP_ENV (the owner keeps them on the live site).
   */
  DEMO_LOGIN: z.enum(['auto', 'true', 'false']).default('auto'),
  /**
   * An owner confirms their email before sending a venue to review (BACKEND_TASKS №16).
   * Default: on, except in production without SMTP, where the link could not reach them.
   */
  REQUIRE_EMAIL_VERIFICATION: z.stringbool().optional(),

  /**
   * SMS to guests (waitlist "your table is ready", BACKEND_TASKS №56). outbox: stored in
   * outbound_messages only (development); http: POSTed as JSON to SMS_HTTP_URL (an SMS gateway).
   */
  SMS_TRANSPORT: z.enum(['outbox', 'http']).default('outbox'),
  /** The gateway endpoint; it receives {from, to, text, reference} and answers 2xx when accepted. */
  SMS_HTTP_URL: z.string().optional(),
  /** Sent as "Authorization: Bearer …" to the gateway. */
  SMS_HTTP_TOKEN: z.string().optional(),
  /** Sender name or number shown to the guest. */
  SMS_FROM: z.string().default('Seatiko'),

  /**
   * Browser push to staff (BACKEND_TASKS №55). outbox: stored in outbound_messages only;
   * webpush: delivered with the VAPID key pair (generate once: npx web-push generate-vapid-keys).
   */
  PUSH_TRANSPORT: z.enum(['outbox', 'webpush']).default('outbox'),
  WEB_PUSH_PUBLIC_KEY: z.string().optional(),
  WEB_PUSH_PRIVATE_KEY: z.string().optional(),
  /** Contact of the sender for push services: mailto:ops@… or https://… */
  WEB_PUSH_SUBJECT: z.string().default('mailto:no-reply@seatiko.md'),

  /** Google's signing keys; only tests change it. */
  GOOGLE_JWKS_URL: z.url().default('https://www.googleapis.com/oauth2/v3/certs'),
  /** Apple's signing keys; only tests change it. */
  APPLE_JWKS_URL: z.url().default('https://appleid.apple.com/auth/keys'),
})
  .superRefine((env, ctx) => {
    if (env.MAIL_TRANSPORT === 'smtp' && !env.SMTP_URL) {
      ctx.addIssue({ code: 'custom', path: ['SMTP_URL'], message: 'MAIL_TRANSPORT=smtp needs SMTP_URL' });
    }
    if (env.SMS_TRANSPORT === 'http' && !env.SMS_HTTP_URL) {
      ctx.addIssue({ code: 'custom', path: ['SMS_HTTP_URL'], message: 'SMS_TRANSPORT=http needs SMS_HTTP_URL' });
    }
    if (env.PUSH_TRANSPORT === 'webpush' && (!env.WEB_PUSH_PUBLIC_KEY || !env.WEB_PUSH_PRIVATE_KEY)) {
      ctx.addIssue({ code: 'custom', path: ['WEB_PUSH_PRIVATE_KEY'], message: 'PUSH_TRANSPORT=webpush needs WEB_PUSH_PUBLIC_KEY and WEB_PUSH_PRIVATE_KEY' });
    }
    // Production refuses settings that are only safe on a developer machine.
    if (env.APP_ENV !== 'production') return;
    if (PUBLIC_JWT_SECRETS.has(env.JWT_SECRET.trim())) {
      ctx.addIssue({ code: 'custom', path: ['JWT_SECRET'], message: 'JWT_SECRET is the public example value; set your own secret in production' });
    }
    if (env.SEED_DEMO_ON_EMPTY_DB) {
      ctx.addIssue({ code: 'custom', path: ['SEED_DEMO_ON_EMPTY_DB'], message: 'demo data (accounts with published passwords) is never seeded in production' });
    }
  });

export type Env = z.infer<typeof envSchema>;

/** Validates process.env at startup; a missing or bad variable stops the app with a clear message. */
export function validateEnv(raw: Record<string, unknown>): Env {
  const normalized = {
    ...raw,
    DATABASE_URL: raw.DATABASE_URL || raw.POSTGRES_URL || raw.POSTGRES_PRISMA_URL,
  };
  const result = envSchema.safeParse(normalized);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment:\n${lines.join('\n')}`);
  }
  return result.data;
}

/** Host and port from PORT or the Go style ADDR. */
export function listenAddress(env: Pick<Env, 'ADDR' | 'PORT'>): { host?: string; port: number } {
  if (env.PORT) return { port: env.PORT };
  const i = env.ADDR.lastIndexOf(':');
  const host = env.ADDR.slice(0, i) || undefined;
  return { host, port: Number(env.ADDR.slice(i + 1)) || 8080 };
}
