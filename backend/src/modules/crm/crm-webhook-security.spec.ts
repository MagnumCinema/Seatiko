import { createHmac } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { Clock } from '../../core/time/time.js';
import type { CrmRepository } from './crm.repository.js';
import { CrmService } from './crm.service.js';

const SECRET = 'webhook-secret';
// The signature window is checked against the real time, so the timestamp must be current.
const NOW = new Date();

function sign(raw: Buffer, ts: string) {
  return createHmac('sha256', SECRET).update(`${ts}:`).update(raw).digest('hex');
}

function setup() {
  const repo = {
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
});
