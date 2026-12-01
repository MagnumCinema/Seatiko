import type { ConfigService } from '@nestjs/config';
import type { Clock } from '../../core/time/time.js';
import type { TwentyRecord } from '../../integrations/twenty/twenty.client.js';
import type { CrmRepository } from './crm.repository.js';
import { CrmService } from './crm.service.js';

/** Links in memory, as crm_links. */
function memoryRepo() {
  const store = new Map<string, Map<string, { twentyId: string; hash: string }>>();
  const of = (kind: string) => store.get(kind) ?? store.set(kind, new Map()).get(kind)!;
  const repo = {
    links: async (kind: string) => new Map(of(kind)),
    saveLinks: async (kind: string, rows: Array<{ seatikoId: string; twentyId: string; hash: string }>) => {
      for (const r of rows) of(kind).set(r.seatikoId, { twentyId: r.twentyId, hash: r.hash });
    },
    dropLinks: async (kind: string, ids: string[]) => {
      for (const id of ids) of(kind).delete(id);
    },
  } as unknown as CrmRepository;
  return { repo, of };
}

function setup(existing: TwentyRecord[] = []) {
  const { repo, of } = memoryRepo();
  const sent: TwentyRecord[][] = [];
  let failOn = '';
  const client = {
    listAll: vi.fn(async () => existing),
    batchUpsert: vi.fn(async (_plural: string, payloads: TwentyRecord[]) => {
      if (payloads.some((p) => p.seatikoShiftId === failOn)) throw new Error('Twenty POST returned 400: bad value');
      sent.push(payloads);
      return payloads.map((p) => ({ id: (p.id as string) ?? `crm-${String(p.seatikoShiftId)}`, seatikoShiftId: p.seatikoShiftId }));
    }),
    delete: vi.fn(async () => {}),
  };
  const config = { get: (key: string) => (key === 'TWENTY_SYNC_INTERVAL_SECONDS' ? 15 : '') } as unknown as ConfigService<never, true>;
  const service = new CrmService(repo, { now: () => new Date('2026-12-01T10:00:00Z') } as Clock, {} as never, {} as never, config as never);
  const push = (rows: Array<{ seatikoId: string; payload: TwentyRecord }>, opts?: { deleteMissing?: boolean }) =>
    (service as unknown as { push: (c: unknown, k: string, r: unknown, o?: unknown) => Promise<Map<string, string>> }).push(client, 'staffShift', rows, opts);
  const failures = () => (service as unknown as { runFailures: Array<{ id: string }> }).runFailures;
  return { client, sent, push, of, failures, failOn: (id: string) => (failOn = id) };
}

const shift = (id: string, hours = 8) => ({ seatikoId: id, payload: { seatikoShiftId: id, hours } });

describe('CRM push (link-based sync)', () => {
  it('adopts the records the CRM already has, then sends only what changed', async () => {
    const t = setup([{ id: 'crm-old', seatikoShiftId: 's1' }]);
    const ids = await t.push([shift('s1'), shift('s2')]);
    expect(t.client.listAll).toHaveBeenCalledTimes(1);
    expect(t.sent[0]).toEqual([
      { id: 'crm-old', seatikoShiftId: 's1', hours: 8 },
      { seatikoShiftId: 's2', hours: 8 },
    ]);
    expect([...ids]).toEqual([
      ['s1', 'crm-old'],
      ['s2', 'crm-s2'],
    ]);

    await t.push([shift('s1'), shift('s2')]);
    expect(t.sent).toHaveLength(1);
    expect(t.client.listAll).toHaveBeenCalledTimes(1);

    await t.push([shift('s1'), shift('s2', 6)]);
    expect(t.sent[1]).toEqual([{ id: 'crm-s2', seatikoShiftId: 's2', hours: 6 }]);
  });

  it('deletes records whose rows are gone', async () => {
    const t = setup();
    await t.push([shift('s1'), shift('s2')], { deleteMissing: true });
    await t.push([shift('s2')], { deleteMissing: true });
    expect(t.client.delete).toHaveBeenCalledWith('staffShifts', 'crm-s1');
    expect([...t.of('staffShift').keys()]).toEqual(['s2']);
  });

  it('skips a row the CRM rejects and sends the rest', async () => {
    const t = setup();
    t.failOn('bad');
    const ids = await t.push([shift('a'), shift('bad'), shift('c')]);
    expect([...ids.keys()]).toEqual(['a', 'c']);
    expect(t.failures().map((f) => f.id)).toEqual(['bad']);
    // The rejected row is tried again next time; the others are not resent.
    t.failOn('');
    await t.push([shift('a'), shift('bad'), shift('c')]);
    expect(t.sent.at(-1)).toEqual([{ seatikoShiftId: 'bad', hours: 8 }]);
  });
});
