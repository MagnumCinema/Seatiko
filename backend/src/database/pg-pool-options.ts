import type { PoolConfig } from 'pg';

/**
 * pg Pool settings for this app.
 *
 * On Vercel the isolate freezes between requests, so idleTimeoutMillis timers do not run and
 * Neon/proxy can close the TCP socket while the pool still holds it. The next query then hangs
 * until the platform kills the invocation (~40–300 s), and every concurrent request waits on the
 * same hung Nest bootstrap promise. Short connect/query limits, keepAlive, and connection rotation
 * make that fail fast and reconnect instead.
 */
export function pgPoolOptions(connectionString: string, vercel = Boolean(process.env.VERCEL)): PoolConfig {
  if (!vercel) {
    return {
      connectionString,
      max: 10,
      connectionTimeoutMillis: 10_000,
    };
  }
  return {
    connectionString,
    max: 3,
    // New TCP connect: Neon wake should succeed or error out instead of waiting forever.
    connectionTimeoutMillis: 10_000,
    // Prefer closing idle clients while the isolate is still scheduled (Fluid / warm).
    idleTimeoutMillis: 5_000,
    allowExitOnIdle: true,
    // Rotate sockets so a thawed isolate is less likely to reuse a server-closed connection.
    maxLifetimeSeconds: 60,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    // Stuck queries (dead socket that still looks open) abort client-side; avoid startup `options`
    // (e.g. statement_timeout) which Neon’s pooled PgBouncer endpoint can reject.
    query_timeout: 15_000,
  };
}

/** Idle Neon/proxy disconnects emit on the pool; without a listener the isolate exits with code 1. */
export function attachPoolErrorHandler(pool: { on(event: 'error', listener: (err: Error) => void): void }, log: (message: string) => void = (m) => console.warn(m)): void {
  pool.on('error', (err) => log(`[pg pool] ${err.message}`));
}
