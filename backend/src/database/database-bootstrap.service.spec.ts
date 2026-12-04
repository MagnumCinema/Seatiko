import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import {
  MIGRATION_LOCK_BUSY,
  MIGRATION_LOCK_KEY,
  SEED_LOCK_KEY,
  migrateWithLock,
  seedIfEmptyWithLock,
  withAdvisoryLock,
} from './database-bootstrap.service.js';
import type { Database } from './database.module.js';

type QueryHandler = (q: string, params: unknown[]) => Promise<{ rows: unknown[] } | void> | { rows: unknown[] } | void;

function fakeDb(handle?: QueryHandler) {
  const steps: string[] = [];
  const released: unknown[] = [];
  const client = {
    query: async (q: string, params: unknown[] = []) => {
      steps.push(`${q} ${JSON.stringify(params)}`);
      if (handle) return handle(q, params);
      if (q.includes('pg_try_advisory_lock')) return { rows: [{ locked: true }] };
      return { rows: [] };
    },
    release: (error?: unknown) => void released.push(error),
  };
  const db = { $client: { connect: async () => client } } as unknown as Database;
  return { db, steps, released, client };
}

function writeJournal(folder: string, when: number): void {
  mkdirSync(join(folder, 'meta'), { recursive: true });
  writeFileSync(
    join(folder, 'meta/_journal.json'),
    JSON.stringify({ version: '7', dialect: 'postgresql', entries: [{ idx: 0, version: '7', when, tag: '0000_probe', breakpoints: true }] }),
  );
}

describe('migrateWithLock', () => {
  const tryLock = `select pg_try_advisory_lock($1) as locked [${MIGRATION_LOCK_KEY}]`;
  const unlock = `select pg_advisory_unlock($1) [${MIGRATION_LOCK_KEY}]`;
  const pendingSql = 'select created_at from drizzle.__drizzle_migrations order by created_at desc limit 1';

  it('skips locking and migrate when the journal is already applied', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'seatiko-migrate-skip-'));
    writeJournal(folder, 1_700_000_000_000);
    const { db, steps, released } = fakeDb((q) => {
      if (q.includes('__drizzle_migrations')) return { rows: [{ created_at: '1700000000000' }] };
      return { rows: [] };
    });
    await migrateWithLock(db, folder, async () => {
      throw new Error('migrate should not run');
    });
    expect(steps).toEqual([`${pendingSql} []`]);
    expect(steps.some((s) => s.includes('pg_try_advisory_lock'))).toBe(false);
    expect(released).toEqual([undefined]);
  });

  it('migrates on one connection holding the try-advisory lock, then unlocks and returns it to the pool', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'seatiko-migrate-run-'));
    writeJournal(folder, 1_700_000_000_100);
    let pendingCalls = 0;
    const { db, steps, released } = fakeDb((q) => {
      if (q.includes('__drizzle_migrations')) {
        pendingCalls += 1;
        // First probe: pending. After lock: still pending so migrate runs.
        return { rows: pendingCalls === 1 ? [{ created_at: '1700000000000' }] : [{ created_at: '1700000000000' }] };
      }
      if (q.includes('pg_try_advisory_lock')) return { rows: [{ locked: true }] };
      return { rows: [] };
    });
    await migrateWithLock(db, folder, async (_db, config) => void steps.push(`migrate ${config.migrationsFolder}`));
    expect(steps).toEqual([
      `${pendingSql} []`,
      tryLock,
      `${pendingSql} []`,
      'migrate ' + folder,
      unlock,
    ]);
    expect(released).toEqual([undefined, undefined]);
  });

  it('re-checks after the lock and skips migrate when another instance already applied', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'seatiko-migrate-race-'));
    writeJournal(folder, 1_700_000_000_100);
    let pendingCalls = 0;
    const { db, steps, released } = fakeDb((q) => {
      if (q.includes('__drizzle_migrations')) {
        pendingCalls += 1;
        return { rows: [{ created_at: pendingCalls === 1 ? '1700000000000' : '1700000000100' }] };
      }
      if (q.includes('pg_try_advisory_lock')) return { rows: [{ locked: true }] };
      return { rows: [] };
    });
    await migrateWithLock(db, folder, async () => {
      throw new Error('migrate should not run');
    });
    expect(steps).toEqual([`${pendingSql} []`, tryLock, `${pendingSql} []`, unlock]);
    expect(released).toEqual([undefined, undefined]);
  });

  it('throws migration_lock_busy when the try-lock is not acquired in time', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'seatiko-migrate-busy-'));
    writeJournal(folder, 1_700_000_000_100);
    const { db, steps, released } = fakeDb((q) => {
      if (q.includes('__drizzle_migrations')) return { rows: [{ created_at: '1700000000000' }] };
      if (q.includes('pg_try_advisory_lock')) return { rows: [{ locked: false }] };
      return { rows: [] };
    });
    await expect(migrateWithLock(db, folder, async () => undefined, { waitMs: 30, pollMs: 10 })).rejects.toThrow(
      MIGRATION_LOCK_BUSY,
    );
    expect(steps.some((s) => s.includes('pg_try_advisory_lock'))).toBe(true);
    expect(steps.some((s) => s.includes('migrate'))).toBe(false);
    expect(released.some((e) => e instanceof Error && e.message === MIGRATION_LOCK_BUSY)).toBe(true);
  });

  it('unlocks and drops the connection when a migration fails', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'seatiko-migrate-fail-'));
    writeJournal(folder, 1_700_000_000_100);
    const { db, steps, released } = fakeDb((q) => {
      if (q.includes('__drizzle_migrations')) return { rows: [{ created_at: '1700000000000' }] };
      if (q.includes('pg_try_advisory_lock')) return { rows: [{ locked: true }] };
      return { rows: [] };
    });
    const failing = async () => {
      throw new Error('type "event_inquiries" already exists');
    };
    await expect(migrateWithLock(db, folder, failing)).rejects.toThrow('already exists');
    expect(steps).toEqual([`${pendingSql} []`, tryLock, `${pendingSql} []`, unlock]);
    expect(released).toHaveLength(2);
    expect(released[1]).toBeInstanceOf(Error);
  });

  it('treats a missing migrations table as pending and migrates under the lock', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'seatiko-migrate-empty-'));
    writeJournal(folder, 1_700_000_000_100);
    const { db, steps, released } = fakeDb((q) => {
      if (q.includes('__drizzle_migrations')) {
        const err = Object.assign(new Error('relation "drizzle.__drizzle_migrations" does not exist'), { code: '42P01' });
        throw err;
      }
      if (q.includes('pg_try_advisory_lock')) return { rows: [{ locked: true }] };
      return { rows: [] };
    });
    await migrateWithLock(db, folder, async (_db, config) => void steps.push(`migrate ${config.migrationsFolder}`));
    expect(steps.filter((s) => s.startsWith('migrate'))).toEqual([`migrate ${folder}`]);
    expect(steps).toContain(tryLock);
    expect(steps).toContain(unlock);
    expect(released).toEqual([undefined, undefined]);
  });
});

describe('seedIfEmptyWithLock', () => {
  const trySeedLock = `select pg_try_advisory_lock($1) as locked [${SEED_LOCK_KEY}]`;
  const unlockSeed = `select pg_advisory_unlock($1) [${SEED_LOCK_KEY}]`;

  it('not empty -> no lock', async () => {
    const { db, steps, released } = fakeDb();
    const outcome = await seedIfEmptyWithLock(db, {
      isEmpty: async () => false,
      seed: async () => {
        throw new Error('seed should not run');
      },
    });
    expect(outcome).toBe('not-empty');
    expect(steps).toEqual([]);
    expect(steps.some((s) => s.includes('pg_try_advisory_lock'))).toBe(false);
    expect(released).toEqual([]);
  });

  it('seed lock busy -> boot continues', async () => {
    const { db, steps, released } = fakeDb((q) => {
      if (q.includes('pg_try_advisory_lock')) return { rows: [{ locked: false }] };
      return { rows: [] };
    });
    let seeded = false;
    const outcome = await seedIfEmptyWithLock(db, {
      waitMs: 30,
      pollMs: 10,
      isEmpty: async () => true,
      seed: async () => {
        seeded = true;
      },
    });
    expect(outcome).toBe('busy');
    expect(seeded).toBe(false);
    expect(steps.some((s) => s.includes('pg_try_advisory_lock'))).toBe(true);
    expect(steps.some((s) => s.includes('pg_advisory_unlock'))).toBe(false);
    expect(released.some((e) => e instanceof Error && e.message === MIGRATION_LOCK_BUSY)).toBe(true);
  });

  it('empty DB acquires the seed lock, re-checks, seeds, then unlocks', async () => {
    const { db, steps, released } = fakeDb((q) => {
      if (q.includes('pg_try_advisory_lock')) return { rows: [{ locked: true }] };
      return { rows: [] };
    });
    let emptyChecks = 0;
    const outcome = await seedIfEmptyWithLock(db, {
      isEmpty: async () => {
        emptyChecks += 1;
        return true;
      },
      seed: async () => void steps.push('seed'),
    });
    expect(outcome).toBe('seeded');
    expect(emptyChecks).toBe(2);
    expect(steps).toEqual([trySeedLock, 'seed', unlockSeed]);
    expect(released).toEqual([undefined]);
  });
});

describe('withAdvisoryLock (seed path)', () => {
  it('acquires SEED_LOCK_KEY via try-lock and unlocks afterwards', async () => {
    const { db, steps, released } = fakeDb((q) => {
      if (q.includes('pg_try_advisory_lock')) return { rows: [{ locked: true }] };
      return { rows: [] };
    });
    await withAdvisoryLock(db, SEED_LOCK_KEY, async () => void steps.push('seed'));
    expect(steps).toEqual([
      `select pg_try_advisory_lock($1) as locked [${SEED_LOCK_KEY}]`,
      'seed',
      `select pg_advisory_unlock($1) [${SEED_LOCK_KEY}]`,
    ]);
    expect(released).toEqual([undefined]);
  });

  it('uses a dedicated lock session instead of the pool when openLockSession is provided', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'seatiko-migrate-unpooled-'));
    writeJournal(folder, 1_700_000_000_100);
    let poolConnects = 0;
    const { db, steps, released } = fakeDb((q) => {
      if (q.includes('__drizzle_migrations')) return { rows: [{ created_at: '1700000000000' }] };
      return { rows: [] };
    });
    const poolConnect = db.$client.connect.bind(db.$client);
    db.$client.connect = async () => {
      poolConnects += 1;
      return poolConnect();
    };
    const dedicatedSteps: string[] = [];
    const dedicatedReleased: unknown[] = [];
    await migrateWithLock(db, folder, async (_db, config) => void dedicatedSteps.push(`migrate ${config.migrationsFolder}`), {
      openLockSession: async () => ({
        client: {
          query: async (q: string, params: unknown[] = []) => {
            dedicatedSteps.push(`${q} ${JSON.stringify(params)}`);
            if (q.includes('__drizzle_migrations')) return { rows: [{ created_at: '1700000000000' }] };
            if (q.includes('pg_try_advisory_lock')) return { rows: [{ locked: true }] };
            return { rows: [] };
          },
        },
        dispose: (error?: Error) => void dedicatedReleased.push(error),
      }),
    });
    expect(poolConnects).toBe(1);
    expect(steps.some((s) => s.includes('pg_try_advisory_lock'))).toBe(false);
    expect(dedicatedSteps[0]).toContain('pg_try_advisory_lock');
    expect(dedicatedSteps).toContain(`migrate ${folder}`);
    expect(dedicatedReleased).toEqual([undefined]);
    expect(released).toEqual([undefined]);
  });
});

/**
 * Concurrent cold starts against a real PostgreSQL server (TEST_DATABASE_URL; the test
 * creates and drops its own database there): without the lock they fail on duplicate objects.
 */
describe.runIf(process.env.TEST_DATABASE_URL)('migrateWithLock on PostgreSQL', () => {
  it('lets several instances boot at once', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'seatiko-migrate-'));
    mkdirSync(join(folder, 'meta'));
    writeFileSync(
      join(folder, '0000_probe.sql'),
      `CREATE TYPE "probe_kind" AS ENUM ('a');--> statement-breakpoint\nSELECT pg_sleep(0.3);--> statement-breakpoint\nCREATE TABLE "probe" ("kind" "probe_kind");`,
    );
    writeFileSync(
      join(folder, 'meta/_journal.json'),
      JSON.stringify({ version: '7', dialect: 'postgresql', entries: [{ idx: 0, version: '7', when: Date.now(), tag: '0000_probe', breakpoints: true }] }),
    );
    const admin = new Pool({ connectionString: process.env.TEST_DATABASE_URL, max: 1 });
    const name = `seatiko_migrate_lock_${process.pid}_${Date.now()}`;
    await admin.query(`CREATE DATABASE ${name}`);
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.pathname = `/${name}`;
    const pools = Array.from({ length: 4 }, () => new Pool({ connectionString: url.toString(), max: 2 }));
    try {
      const results = await Promise.allSettled(pools.map((pool) => migrateWithLock(drizzle({ client: pool }) as unknown as Database, folder)));
      expect(results.filter((r) => r.status === 'rejected')).toEqual([]);
      const applied = await pools[0].query('select count(*)::int as n from drizzle.__drizzle_migrations');
      expect(applied.rows[0].n).toBe(1);
    } finally {
      await Promise.all(pools.map((pool) => pool.end()));
      await admin.query(`DROP DATABASE IF EXISTS ${name}`);
      await admin.end();
    }
  });
});
