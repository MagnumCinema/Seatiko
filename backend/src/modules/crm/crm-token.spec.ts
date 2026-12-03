import type { ConfigService } from '@nestjs/config';
import type { Clock } from '../../core/time/time.js';
import type { CrmRepository } from './crm.repository.js';
import { CrmService, CrmSyncError, isTokenError } from './crm.service.js';

// BACKEND_TASKS №84: a 401 is retried once and reported with a code and a hint; one object can be resent.

function setup() {
  const repo = {
    invalidateOne: vi.fn(async () => {}),
    link: vi.fn(async (): Promise<{ twentyId: string; syncedAt: string } | undefined> => undefined),
  };
  const values: Record<string, unknown> = { TWENTY_API_KEY: 'key', TWENTY_BASE_URL: 'http://twenty.test', TWENTY_SYNC_INTERVAL_SECONDS: 15 };
  const config = { get: (key: string) => values[key] ?? '' } as unknown as ConfigService<never, true>;
  const service = new CrmService(repo as unknown as CrmRepository, { now: () => new Date('2026-12-01T10:00:00Z') } as Clock, {} as never, {} as never, config as never);
  const sync = vi.fn(async () => {});
  const internals = service as unknown as { sync: typeof sync; runFailures: Array<{ kind: string; id: string; error: string }> };
  internals.sync = sync;
  return { service, repo, sync, internals };
}

const unauthorized = new Error('Twenty GET /rest/metadata/objects returned 401: Token invalid');

describe('CRM token errors and single-object sync', () => {
  it('recognises a 401 from Twenty', () => {
    expect(isTokenError(unauthorized)).toBe(true);
    expect(isTokenError(new Error('Twenty POST /rest/batch/people returned 400: bad'))).toBe(false);
  });

  it('retries a 401 once before failing', async () => {
    const t = setup();
    t.sync.mockRejectedValueOnce(unauthorized);
    await t.service.reconcile();
    expect(t.sync).toHaveBeenCalledTimes(2);
    expect(t.service.status()).toMatchObject({ healthy: true });
    expect(t.service.status().last_error_code).toBeUndefined();
  });

  it('reports a key that stays refused with a code and a hint', async () => {
    const t = setup();
    t.sync.mockRejectedValue(unauthorized);
    const error = await t.service.reconcile().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CrmSyncError);
    expect((error as CrmSyncError).code).toBe('crm_token_invalid');
    expect(t.service.status()).toMatchObject({ healthy: false, last_error_code: 'crm_token_invalid' });
    expect(t.service.status().hint).toContain('TWENTY_API_KEY');
  });

  it('other failures keep the generic code', async () => {
    const t = setup();
    t.sync.mockRejectedValue(new Error('Twenty GET /x returned 500: down'));
    const error = await t.service.reconcile().catch((e: unknown) => e);
    expect((error as CrmSyncError).code).toBe('crm_sync_failed');
    expect(t.sync).toHaveBeenCalledTimes(1);
    expect(t.service.status().hint).toBeUndefined();
  });

  it('resends one object and tells whether the CRM has it', async () => {
    const t = setup();
    t.repo.link.mockResolvedValueOnce({ twentyId: 'crm-1', syncedAt: '2026-12-01 10:00:00+00' });
    await expect(t.service.syncOne('companies', 'app-1')).resolves.toEqual({ twentyId: 'crm-1', syncedAt: '2026-12-01T10:00:00Z' });
    expect(t.repo.invalidateOne).toHaveBeenCalledWith('company', 'app-1');

    await expect(t.service.syncOne('people', 'u-1')).resolves.toEqual({ twentyId: null, error: 'not_in_crm' });

    t.sync.mockImplementationOnce(async () => {
      t.internals.runFailures = [{ kind: 'reservation', id: 'r-1', error: 'Twenty POST returned 400: bad' }];
    });
    await expect(t.service.syncOne('reservations', 'r-1')).resolves.toEqual({ twentyId: null, error: 'Twenty POST returned 400: bad' });
  });
});
