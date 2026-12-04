import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema.js';
import { DomainError } from '../../core/errors/domain-error.js';
import type { Clock } from '../../core/time/time.js';
import type { Mailer } from '../../integrations/messaging/mailer.js';
import type { LaunchRepository, LaunchSubRow } from './launch.repository.js';
import { LaunchService } from './launch.service.js';

const chisinau = {
  id: 'city-chisinau',
  slug: 'chisinau',
  name: { ru: 'Кишинёв', en: 'Chișinău', ro: 'Chișinău' },
  available: false,
  country: 'MD',
  center: { lat: 47, lng: 28 },
  bounds: { south: 46, west: 28, north: 48, east: 29 },
};

function sub(over: Partial<LaunchSubRow> = {}): LaunchSubRow {
  return {
    id: 'sub-1',
    cityId: 'city-chisinau',
    email: 'ada@example.md',
    userId: null,
    unsubToken: 'tok-ada-unsub-token-xx',
    createdAt: '2026-12-01T10:00:00.000Z',
    notifiedAt: null,
    ...over,
  };
}

function setup(city = { ...chisinau }) {
  let current = { ...city };
  const pending: LaunchSubRow[] = [];
  const locales = new Map<string, string>();
  const repo = {
    getCity: vi.fn(async (id: string) => (id === current.id ? { ...current } : undefined)),
    setAvailable: vi.fn(async (_id: string, available: boolean) => {
      if (current.available === available) return false;
      current = { ...current, available };
      return true;
    }),
    listPending: vi.fn(async () => pending.filter((s) => !s.notifiedAt).map((s) => ({ ...s }))),
    markNotified: vi.fn(async (id: string, at: string) => {
      const row = pending.find((s) => s.id === id);
      if (row && !row.notifiedAt) row.notifiedAt = at;
    }),
    localesByUserIds: vi.fn(async (ids: string[]) => {
      const out = new Map<string, string>();
      for (const id of ids) if (locales.has(id)) out.set(id, locales.get(id)!);
      return out;
    }),
    findActive: vi.fn(),
    insert: vi.fn(),
    deleteByToken: vi.fn(),
  } as unknown as LaunchRepository;
  const send = vi.fn(async () => ({ id: 'm1', status: 'LOGGED' as const, transport: 'outbox' }));
  const mailer = { send } as unknown as Mailer;
  const clock = { now: () => new Date('2026-12-04T12:00:00Z') } as Clock;
  const config = { get: () => 'https://seatiko.test' } as unknown as ConfigService<Env, true>;
  const service = new LaunchService(repo, mailer, clock, config);
  return { service, repo, send, pending, locales, get city() { return current; } };
}

describe('LaunchService.setAvailable', () => {
  it('flips available and emails each pending subscriber once with kind city_launch', async () => {
    const t = setup();
    t.pending.push(sub(), sub({ id: 'sub-2', email: 'bob@example.md', userId: 'u-bob', unsubToken: 'tok-bob-unsub-token-yy' }));
    t.locales.set('u-bob', 'en');

    const out = await t.service.setAvailable('city-chisinau', true);

    expect(out).toMatchObject({ flipped: true, notified: 2, city: { id: 'city-chisinau', available: true } });
    expect(t.repo.setAvailable).toHaveBeenCalledWith('city-chisinau', true);
    expect(t.send).toHaveBeenCalledTimes(2);
    expect(t.send.mock.calls[0]?.[0]).toMatchObject({
      to: 'ada@example.md',
      kind: 'city_launch',
      subject: 'Seatiko уже в городе Кишинёв',
    });
    expect(t.send.mock.calls[0]?.[0].text).toContain('/api/v1/launch-subscriptions/tok-ada-unsub-token-xx/unsubscribe');
    expect(t.send.mock.calls[1]?.[0]).toMatchObject({
      to: 'bob@example.md',
      kind: 'city_launch',
      userId: 'u-bob',
      subject: 'Seatiko is live in Chișinău',
    });
    expect(t.pending.every((s) => s.notifiedAt === '2026-12-04T12:00:00.000Z')).toBe(true);
  });

  it('is idempotent: a second flip to true only mails remaining pending subscribers', async () => {
    const t = setup({ ...chisinau, available: true });
    t.pending.push(sub({ notifiedAt: '2026-12-03T00:00:00.000Z' }), sub({ id: 'sub-new', email: 'new@example.md', unsubToken: 'tok-new-unsub-token-zz' }));

    const out = await t.service.setAvailable('city-chisinau', true);

    expect(out).toMatchObject({ flipped: false, notified: 1 });
    expect(t.repo.setAvailable).not.toHaveBeenCalled();
    expect(t.send).toHaveBeenCalledTimes(1);
    expect(t.send.mock.calls[0]?.[0].to).toBe('new@example.md');
  });

  it('turning available off does not send launch mail', async () => {
    const t = setup({ ...chisinau, available: true });
    t.pending.push(sub());
    const out = await t.service.setAvailable('city-chisinau', false);
    expect(out).toMatchObject({ flipped: true, notified: 0, city: { available: false } });
    expect(t.send).not.toHaveBeenCalled();
  });

  it('404 when the city is missing', async () => {
    const t = setup();
    await expect(t.service.setAvailable('nope', true)).rejects.toMatchObject({ code: 'city_not_found' } satisfies Partial<DomainError>);
  });

  it('leaves subscribers pending when Mailer returns FAILED so a later PATCH can retry', async () => {
    const t = setup();
    t.pending.push(sub(), sub({ id: 'sub-2', email: 'bob@example.md', unsubToken: 'tok-bob-unsub-token-yy' }));
    t.send
      .mockResolvedValueOnce({ id: 'm-fail', status: 'FAILED', transport: 'smtp' })
      .mockResolvedValueOnce({ id: 'm-ok', status: 'SENT', transport: 'smtp' });

    const out = await t.service.setAvailable('city-chisinau', true);

    expect(out).toMatchObject({ flipped: true, notified: 1 });
    expect(t.repo.markNotified).toHaveBeenCalledTimes(1);
    expect(t.repo.markNotified).toHaveBeenCalledWith('sub-2', '2026-12-04T12:00:00.000Z');
    expect(t.pending.find((s) => s.id === 'sub-1')?.notifiedAt).toBeNull();
    expect(t.pending.find((s) => s.id === 'sub-2')?.notifiedAt).toBe('2026-12-04T12:00:00.000Z');
  });
});
