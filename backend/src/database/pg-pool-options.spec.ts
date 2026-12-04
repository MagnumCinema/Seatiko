import { attachPoolErrorHandler, pgPoolOptions } from './pg-pool-options.js';

describe('pgPoolOptions', () => {
  it('keeps a larger pool off Vercel without query_timeout', () => {
    expect(pgPoolOptions('postgres://u:p@localhost/db', false)).toEqual({
      connectionString: 'postgres://u:p@localhost/db',
      max: 10,
      connectionTimeoutMillis: 10_000,
    });
  });

  it('tightens timeouts and rotates connections on Vercel', () => {
    const opts = pgPoolOptions('postgres://u:p@ep.neon.tech/db', true);
    expect(opts).toMatchObject({
      max: 3,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 5_000,
      allowExitOnIdle: true,
      maxLifetimeSeconds: 60,
      keepAlive: true,
      query_timeout: 15_000,
    });
    expect(opts).not.toHaveProperty('options');
  });
});

describe('attachPoolErrorHandler', () => {
  it('registers an error listener so idle disconnects do not crash the isolate', () => {
    const listeners: Array<(err: Error) => void> = [];
    const messages: string[] = [];
    attachPoolErrorHandler(
      { on: (_event, listener) => void listeners.push(listener) },
      (m) => messages.push(m),
    );
    expect(listeners).toHaveLength(1);
    listeners[0]!(new Error('Connection terminated unexpectedly'));
    expect(messages).toEqual(['[pg pool] Connection terminated unexpectedly']);
  });
});
