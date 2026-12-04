import { createHmac } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { Clock } from '../../core/time/time.js';
import { CrmRepository } from './crm.repository.js';
import { CrmService } from './crm.service.js';

const SECRET = 'webhook-secret';
// The signature window is checked against the real time, so the timestamp must be current.
const NOW = new Date();

function sign(raw: Buffer, ts: string) {
  return createHmac('sha256', SECRET).update(`${ts}:`).update(raw).digest('hex');
}

function setup() {
  // Every record in these events is the one the sync created, unless a test says otherwise.
  const linked: Record<string, string> = { 'user-victim': 'twenty-person-1', app1: 'twenty-company-1', 'inq-1': 'twenty-event-1', 'inq-2': 'twenty-event-2' };
  const repo = {
    link: vi.fn(async (_kind: string, id: string) => (linked[id] ? { twentyId: linked[id], syncedAt: '' } : undefined)),
    updateUserFromCrm: vi.fn(async () => 'ok' as const),
    invalidateLink: vi.fn(async () => {}),
    application: vi.fn(async () => ({ id: 'app1', cityId: 'city-balti' })),
    cities: vi.fn(async () => [{ id: 'city-balti', name: 'Bălți' }]),
    updateApplicationFromCrm: vi.fn(async () => {}),
    setSupportStatusFromCrm: vi.fn(async () => 'ok' as const),
    setInquiryStatusFromCrm: vi.fn(async () => 'ok' as const),
  };
  const values: Record<string, unknown> = {
    TWENTY_API_KEY: 'key',
    TWENTY_BASE_URL: 'http://twenty.test',
    TWENTY_WEBHOOK_SECRET: SECRET,
    TWENTY_SYNC_INTERVAL_SECONDS: 15,
  };
  const config = { get: (key: string) => values[key] ?? '' } as unknown as ConfigService<never, true>;
  const service = new CrmService(repo as unknown as CrmRepository, { now: () => NOW } as Clock, {} as never, {} as never, config as never);
  const trigger = vi.spyOn(service, 'trigger').mockImplementation(() => undefined);
  const post = async (body: unknown) => {
    const raw = Buffer.from(JSON.stringify(body));
    const ts = String(NOW.getTime());
    return service.webhook(raw, sign(raw, ts), ts);
  };
  return { repo, service, trigger, post };
}

describe('CRM webhook: login email and rejected edits', () => {
  it('does not apply a CRM email change to the Seatiko login address (person.updated)', async () => {
    const { repo, post } = setup();
    await post({
      eventName: 'person.updated',
      data: {
        id: 'twenty-person-1',
        seatikoUserId: 'user-victim',
        name: { firstName: 'Ada', lastName: 'Lovelace' },
        emails: { primaryEmail: 'attacker@evil.example' },
        phones: { primaryPhoneNumber: '69123456', primaryPhoneCallingCode: '+373' },
        seatikoLocale: 'ro',
      },
    });
    expect(repo.updateUserFromCrm).toHaveBeenCalledWith(
      'user-victim',
      {
        firstName: 'Ada',
        lastName: 'Lovelace',
        phone: '+37369123456',
        locale: 'ro',
      },
      NOW.toISOString(),
    );
  });

  it('ignores an edit from a record that is not the one linked to that id, and restores it', async () => {
    const { repo, post } = setup();
    const result = await post({ eventName: 'person.updated', data: { id: 'twenty-other', seatikoUserId: 'user-victim', name: { firstName: 'Mallory' } } });
    expect(result).toEqual({ ok: true, applied: false });
    expect(repo.updateUserFromCrm).not.toHaveBeenCalled();
    expect(repo.invalidateLink).toHaveBeenCalledWith('twenty-other');
  });

  it('waits for the running sync to link a new record instead of dropping its edit', async () => {
    const { repo, service, post } = setup();
    let finish!: () => void;
    const running = new Promise<void>((resolve) => (finish = resolve));
    Object.assign(service, { running });
    let saved = false;
    repo.link.mockImplementation(async () => (saved ? { twentyId: 'twenty-new', syncedAt: '' } : undefined));
    const result = post({ eventName: 'person.updated', data: { id: 'twenty-new', seatikoUserId: 'user-new', name: { firstName: 'Ana' } } });
    await vi.waitFor(() => expect(repo.link).toHaveBeenCalledTimes(1));
    expect(repo.updateUserFromCrm).not.toHaveBeenCalled();
    saved = true;
    finish();
    await expect(result).resolves.toEqual({ ok: true, applied: true });
    expect(repo.updateUserFromCrm).toHaveBeenCalledTimes(1);
    expect(repo.invalidateLink).toHaveBeenCalledWith('twenty-new');
  });

  it('looks again when the sync finishes while the first lookup is still on its way back', async () => {
    const { repo, service, post } = setup();
    Object.assign(service, { running: Promise.resolve() });
    repo.link.mockImplementationOnce(async () => {
      Object.assign(service, { running: undefined });
      return undefined;
    });
    repo.link.mockImplementation(async () => ({ twentyId: 'twenty-new', syncedAt: '' }));
    const result = await post({ eventName: 'person.updated', data: { id: 'twenty-new', seatikoUserId: 'user-new', name: { firstName: 'Ana' } } });
    expect(result).toEqual({ ok: true, applied: true });
    expect(repo.link).toHaveBeenCalledTimes(2);
    expect(repo.updateUserFromCrm).toHaveBeenCalledTimes(1);
  });

  it('still invalidates the CRM link and triggers sync when applyEvent rejects invalid_fields', async () => {
    const { repo, trigger, post } = setup();
    await expect(
      post({
        eventName: 'company.updated',
        data: {
          id: 'twenty-company-1',
          seatikoId: 'app1',
          latitude: 999,
        },
      }),
    ).rejects.toThrow('invalid_fields');
    expect(repo.invalidateLink).toHaveBeenCalledWith('twenty-company-1');
    expect(trigger).toHaveBeenCalled();
  });

  it('still invalidates the CRM link and triggers sync when the status is rejected', async () => {
    const { repo, trigger, post } = setup();
    await expect(
      post({ eventName: 'eventRequest.updated', data: { id: 'twenty-event-1', seatikoInquiryId: 'inq-1', requestStatus: 'WRONG' } }),
    ).rejects.toThrow('invalid_status');
    expect(repo.setInquiryStatusFromCrm).not.toHaveBeenCalled();
    expect(repo.invalidateLink).toHaveBeenCalledWith('twenty-event-1');
    expect(trigger).toHaveBeenCalled();
  });

  it('does not invalidate the link for an API echo', async () => {
    const { repo, trigger, post } = setup();
    const result = await post({
      eventName: 'person.updated',
      data: {
        id: 'twenty-person-echo',
        seatikoUserId: 'user-1',
        emails: { primaryEmail: 'x@y.z' },
        updatedBy: { source: 'API' },
      },
    });
    expect(result).toEqual({ ok: true, applied: false });
    expect(repo.updateUserFromCrm).not.toHaveBeenCalled();
    expect(repo.invalidateLink).not.toHaveBeenCalled();
    expect(trigger).not.toHaveBeenCalled();
  });

  it('keeps the rejection reason when invalidating the link fails too', async () => {
    const { repo, post } = setup();
    repo.invalidateLink.mockRejectedValue(new Error('db down'));
    await expect(
      post({ eventName: 'eventRequest.updated', data: { id: 'twenty-event-2', seatikoInquiryId: 'inq-2', requestStatus: 'WRONG' } }),
    ).rejects.toThrow('invalid_status');
  });

  it('never writes the email in the repository', async () => {
    const written: Record<string, unknown>[] = [];
    const db = {
      select: () => ({ from: () => ({ where: async () => [{ id: 'u1', email: 'real@example.md', firstName: 'A', lastName: 'B', deletedAt: null }] }) }),
      update: () => ({ set: (values: Record<string, unknown>) => (written.push(values), { where: async () => {} }) }),
    };
    const input = { firstName: 'Ada', lastName: 'L', phone: '', locale: 'ro', email: 'attacker@evil.example' };
    await new CrmRepository(db as never).updateUserFromCrm('u1', input, NOW.toISOString());
    expect(written).toHaveLength(1);
    expect(written[0]).not.toHaveProperty('email');
    expect(written[0]).toMatchObject({ firstName: 'Ada', locale: 'ro' });
  });

  it('sends the Seatiko email back to the CRM on the next sync', async () => {
    const links = new Map([['u1', { twentyId: 'twenty-u1', hash: '' }]]);
    const empty = async () => [];
    const repo = {
      updateUserFromCrm: async () => 'ok' as const,
      link: async (_kind: string, id: string) => links.get(id),
      invalidateLink: async (id: string) => {
        for (const l of links.values()) if (l.twentyId === id) l.hash = '';
      },
      users: async () => [{ id: 'u1', email: 'real@example.md', firstName: 'Ada', lastName: 'L', phone: '', role: 'guest', locale: 'ro', createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(), deletedAt: null }],
      links: async (kind: string) => new Map(kind === 'person' ? links : []),
      saveLinks: async (kind: string, rows: Array<{ seatikoId: string; twentyId: string; hash: string }>) => {
        if (kind === 'person') for (const r of rows) links.set(r.seatikoId, { twentyId: r.twentyId, hash: r.hash });
      },
      dropLinks: async () => {},
      applications: empty, activities: empty, cities: empty, reservations: empty, staff: empty, shifts: empty,
      eventInquiries: empty, changeRequests: empty, supportRequests: empty, openPlaces: empty,
      roleNames: async () => new Map(), approvedChanges: async () => new Map(),
      venueStats: async () => new Map(), payrollStats: async () => new Map(),
    };
    const sent: Record<string, unknown[]> = {};
    const client = {
      checkSchema: async () => {},
      listAll: empty,
      batchUpsert: async (plural: string, rows: unknown[]) => ((sent[plural] = rows), []),
    };
    const config = { get: (key: string) => (key === 'TWENTY_WEBHOOK_SECRET' ? SECRET : key === 'TWENTY_SYNC_INTERVAL_SECONDS' ? 15 : '') } as unknown as ConfigService<never, true>;
    const service = new CrmService(repo as unknown as CrmRepository, { now: () => NOW } as Clock, {} as never, {} as never, config as never);
    Object.assign(service, { client });
    vi.spyOn(service, 'trigger').mockImplementation(() => undefined);

    // The first sync stores the real hash, so an unchanged person is not sent again.
    await service.reconcile();
    delete sent.people;
    await service.reconcile();
    expect(sent.people).toBeUndefined();

    const raw = Buffer.from(JSON.stringify({ eventName: 'person.updated', data: { id: 'twenty-u1', seatikoUserId: 'u1', emails: { primaryEmail: 'attacker@evil.example' } } }));
    const ts = String(NOW.getTime());
    await service.webhook(raw, sign(raw, ts), ts);
    await service.reconcile();

    expect(sent.people).toEqual([expect.objectContaining({ id: 'twenty-u1', emails: expect.objectContaining({ primaryEmail: 'real@example.md' }) })]);
  });
});
