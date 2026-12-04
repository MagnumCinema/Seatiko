import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDrizzle } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { Env } from '../config/env.schema.js';
import { Client, type PoolClient, type QueryResult } from 'pg';
import type { Database } from './database.module.js';
import migrationsSnapshot from './migrations-snapshot.json';
import { CITIES } from './reference/cities.js';
import { cities, users } from './schema/index.js';
import demoStateSnapshot from './seed/demo-state.json';
import { importGoState } from './seed/import-go-state.js';

function resolveExistingPath(candidates: string[]): string | undefined {
  return candidates.find((p) => existsSync(p));
}

function materializeBundledMigrations(files: Record<string, string>): string {
  const dir = '/tmp/seatiko-migrations';
  for (const [rel, content] of Object.entries(files)) {
    const dest = join(dir, rel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, content, 'utf8');
  }
  return dir;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Session advisory lock held while migrating. Serverless cold starts (several instances
 * booting at once) would otherwise run the same migration concurrently and fail on
 * duplicate objects; with the lock the others wait, then find nothing pending.
 */
export const MIGRATION_LOCK_KEY = 7_311_942_051;

/** Held while the demo data is seeded, so two cold starts on an empty database cannot both seed. */
export const SEED_LOCK_KEY = 7_311_942_052;

/** Thrown when try-lock polling exhausts without acquiring the advisory lock. */
export const MIGRATION_LOCK_BUSY = 'migration_lock_busy';

/** Poll interval while waiting for pg_try_advisory_lock (kept under the Vercel 25s init cap). */
export const LOCK_POLL_INTERVAL_MS = 250;

/** Max time to poll for an advisory lock before failing with MIGRATION_LOCK_BUSY. */
export const LOCK_WAIT_MS = 15_000;

/** Minimal query surface shared by PoolClient and a dedicated Client. */
export type SqlClient = {
  query: PoolClient['query'];
};

export type LockSession = {
  client: SqlClient;
  dispose: (failure?: Error) => void | Promise<void>;
};

export type AdvisoryLockOptions = {
  waitMs?: number;
  pollMs?: number;
  busyMessage?: string;
  /** Direct (unpooled) URL so session locks stay on one backend; falls back to the app pool. */
  lockUrl?: string;
  /** Test seam / override for opening the lock connection. */
  openLockSession?: () => Promise<LockSession>;
};

type JournalFile = { entries: Array<{ when: number }> };

/** Newest `when` in the migrations journal (drizzle's folderMillis high-water mark). */
export function newestJournalMillis(migrationsFolder: string): number | undefined {
  const journalPath = join(migrationsFolder, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as JournalFile;
  if (!journal.entries?.length) return undefined;
  return Math.max(...journal.entries.map((entry) => entry.when));
}

function isUndefinedRelation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code: string }).code === '42P01';
}

/**
 * Same pending rule as drizzle's migrator: a journal entry applies when there is no
 * last row, or its folderMillis (`when`) is greater than the newest applied `created_at`.
 * Missing migrations table/schema ⇒ treat as pending (empty DB).
 */
export async function hasPendingMigrations(client: SqlClient, migrationsFolder: string): Promise<boolean> {
  const newest = newestJournalMillis(migrationsFolder);
  if (newest === undefined) return false;
  let result: QueryResult<{ created_at: string }>;
  try {
    result = await client.query<{ created_at: string }>(
      'select created_at from drizzle.__drizzle_migrations order by created_at desc limit 1',
    );
  } catch (error) {
    if (isUndefinedRelation(error)) return true;
    throw error;
  }
  const last = result.rows[0];
  if (!last) return true;
  return Number(last.created_at) < newest;
}

/** Opens a dedicated Client on lockUrl (no query_timeout) or checks out a pooled connection. */
export async function openLockSession(db: Database, lockUrl?: string): Promise<LockSession> {
  if (lockUrl) {
    // Unpooled / direct: session advisory locks must stay on one backend (PgBouncer transaction
    // mode can unlock on a different connection and leave the lock held forever).
    const client = new Client({ connectionString: lockUrl, connectionTimeoutMillis: 10_000 });
    await client.connect();
    return {
      client,
      dispose: async () => {
        await client.end().catch(() => undefined);
      },
    };
  }
  const client = await db.$client.connect();
  return {
    client,
    dispose: (failure) => {
      client.release(failure);
    },
  };
}

/**
 * Runs `fn` while one connection holds the session advisory lock `key`.
 * Uses pg_try_advisory_lock with a short poll so a held lock cannot sit under
 * query_timeout / the Vercel init cap the way blocking pg_advisory_lock does.
 * Prefer DATABASE_URL_UNPOOLED via options.lockUrl on Neon pooled deployments.
 */
export async function withAdvisoryLock<T>(
  db: Database,
  key: number,
  fn: (client: SqlClient) => Promise<T>,
  options: AdvisoryLockOptions = {},
): Promise<T> {
  const waitMs = options.waitMs ?? LOCK_WAIT_MS;
  const pollMs = options.pollMs ?? LOCK_POLL_INTERVAL_MS;
  const busyMessage = options.busyMessage ?? MIGRATION_LOCK_BUSY;
  const session = await (options.openLockSession?.() ?? openLockSession(db, options.lockUrl));
  let failure: Error | undefined;
  let acquired = false;
  try {
    const deadline = Date.now() + waitMs;
    for (;;) {
      const result = await session.client.query<{ locked: boolean }>('select pg_try_advisory_lock($1) as locked', [key]);
      if (result.rows[0]?.locked) {
        acquired = true;
        break;
      }
      if (Date.now() >= deadline) {
        throw new Error(busyMessage);
      }
      await sleep(pollMs);
    }
    try {
      return await fn(session.client);
    } finally {
      if (acquired) {
        await session.client.query('select pg_advisory_unlock($1)', [key]);
      }
    }
  } catch (error) {
    failure = error instanceof Error ? error : new Error(String(error));
    throw error;
  } finally {
    await session.dispose(failure);
  }
}

/**
 * Runs migrations only when the journal is ahead of the DB. Up-to-date cold starts
 * skip the lock entirely; when pending, try-lock on an unpooled client (when configured)
 * with re-check, then migrate.
 */
export async function migrateWithLock(
  db: Database,
  migrationsFolder: string,
  run: typeof migrate = migrate,
  options: AdvisoryLockOptions = {},
): Promise<void> {
  const probe = await db.$client.connect();
  let probeFailure: Error | undefined;
  try {
    if (!(await hasPendingMigrations(probe, migrationsFolder))) return;
  } catch (error) {
    probeFailure = error instanceof Error ? error : new Error(String(error));
    throw error;
  } finally {
    probe.release(probeFailure);
  }

  await withAdvisoryLock(
    db,
    MIGRATION_LOCK_KEY,
    async (client) => {
      if (!(await hasPendingMigrations(client, migrationsFolder))) return;
      await run(drizzle({ client: client as PoolClient, casing: 'snake_case' }), { migrationsFolder });
    },
    options,
  );
}

export type SeedIfEmptyOptions = AdvisoryLockOptions & {
  isEmpty: () => Promise<boolean>;
  seed: () => Promise<void>;
};

export type SeedIfEmptyOutcome = 'not-empty' | 'seeded' | 'busy';

/**
 * Demo seed is optional: probe emptiness without a lock first (so a non-empty prod DB
 * never opens a direct connection or waits on SEED_LOCK_KEY). Only when empty take the
 * lock, re-check, and seed. A busy lock (including a leaked advisory lock) returns
 * `'busy'` instead of throwing so the app can keep serving.
 */
export async function seedIfEmptyWithLock(db: Database, options: SeedIfEmptyOptions): Promise<SeedIfEmptyOutcome> {
  if (!(await options.isEmpty())) return 'not-empty';
  try {
    await withAdvisoryLock(
      db,
      SEED_LOCK_KEY,
      async () => {
        if (!(await options.isEmpty())) return;
        await options.seed();
      },
      options,
    );
    return 'seeded';
  } catch (error) {
    if (error instanceof Error && error.message === (options.busyMessage ?? MIGRATION_LOCK_BUSY)) {
      return 'busy';
    }
    throw error;
  }
}

/**
 * Brings the database up to date before the app serves traffic: pending migrations,
 * then the reference cities. Demo data is loaded automatically only when explicitly
 * enabled via SEED_DEMO_ON_EMPTY_DB=true and the users table is still empty.
 */
@Injectable()
export class DatabaseBootstrap implements OnModuleInit {
  private readonly logger = new Logger(DatabaseBootstrap.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async onModuleInit(): Promise<void> {
    const lockUrl = this.config.get('DATABASE_URL_UNPOOLED', { infer: true });
    if (this.config.get('DB_MIGRATE_ON_START', { infer: true })) {
      let migrationsFolder = resolveExistingPath([
        join(__dirname, 'migrations'),
        join(process.cwd(), 'dist/database/migrations'),
        join(process.cwd(), 'src/database/migrations'),
        join(process.cwd(), 'backend/dist/database/migrations'),
        join(process.cwd(), 'backend/src/database/migrations'),
      ]);
      if (!migrationsFolder && Object.keys(migrationsSnapshot).length > 0) {
        migrationsFolder = materializeBundledMigrations(migrationsSnapshot as Record<string, string>);
      }
      if (migrationsFolder) {
        await migrateWithLock(this.db, migrationsFolder, migrate, { lockUrl });
      } else {
        this.logger.warn('migrations folder not found; skipping auto-migrate');
      }
    }
    await this.db
      .insert(cities)
      .values(CITIES)
      .onConflictDoUpdate({
        target: cities.id,
        set: { slug: sql`excluded.slug`, name: sql`excluded.name`, country: sql`excluded.country`, center: sql`excluded.center`, bounds: sql`excluded.bounds` },
      });

    if (this.config.get('SEED_DEMO_ON_EMPTY_DB', { infer: true })) {
      await this.seedDemoIfEmpty(lockUrl);
    }
    this.logger.log('database ready');
  }

  /**
   * Probe emptiness on the pool (no lock). Only an empty DB takes SEED_LOCK_KEY,
   * re-checks, and seeds. A busy seed lock is logged and ignored so boot continues.
   */
  private async seedDemoIfEmpty(lockUrl?: string): Promise<void> {
    const isEmpty = async () => {
      const [existingUser] = await this.db.select({ id: users.id }).from(users).limit(1);
      return !existingUser;
    };
    const outcome = await seedIfEmptyWithLock(this.db, {
      lockUrl,
      isEmpty,
      seed: () => this.seedDemoData(),
    });
    if (outcome === 'busy') {
      this.logger.warn('demo seed skipped: seed advisory lock busy; continuing without demo data');
    }
  }

  private async seedDemoData(): Promise<void> {
    const demoPath = resolveExistingPath([
      join(__dirname, 'seed/demo-state.json'),
      join(process.cwd(), 'dist/database/seed/demo-state.json'),
      join(process.cwd(), 'src/database/seed/demo-state.json'),
      join(process.cwd(), 'backend/dist/database/seed/demo-state.json'),
      join(process.cwd(), 'backend/src/database/seed/demo-state.json'),
    ]);
    const demo = (demoPath
      ? JSON.parse(readFileSync(demoPath, 'utf8'))
      : demoStateSnapshot) as { generated_at: string; state: unknown };
    const shiftMs = Date.now() - new Date(demo.generated_at).getTime();
    const report = await importGoState(this.db, demo.state as never, { replace: true, shiftMs });
    this.logger.log(`seeded demo data into empty database: ${JSON.stringify(report)}`);
  }
}
