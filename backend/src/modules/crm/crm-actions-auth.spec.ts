import { createHmac } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { CrmActionsService } from './crm-actions.service.js';

function run(admin: string | undefined) {
  const config = { get: (key: string) => (key === 'TWENTY_ACTIONS_SECRET' ? 'secret' : '') } as unknown as ConfigService<never, true>;
  const service = new CrmActionsService({ adminByEmail: async () => admin } as never, {} as never, {} as never, config as never);
  const raw = Buffer.from(JSON.stringify({ action: 'support.reply', id: 'support-1', actor_email: 'member@example.md' }));
  const ts = String(Date.now());
  return service.run(raw, createHmac('sha256', 'secret').update(`${ts}:`).update(raw).digest('hex'), ts);
}

describe('support.reply is allowed only to a Seatiko admin', () => {
  it('refuses a member who is not an admin', async () => {
    await expect(run(undefined)).rejects.toThrow('actor_not_admin');
  });

  it('allows an admin', async () => {
    await expect(run('admin-1')).resolves.toEqual({ action: 'support.reply', result: { allowed: true } });
  });
});
