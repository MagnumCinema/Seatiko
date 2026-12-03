import { describe, expect, it, vi } from 'vitest';
import { PlatformAuditService } from './platform-audit.js';

function fakeDb(role?: string) {
  const values = vi.fn();
  const db = {
    select: () => ({ from: () => ({ where: async () => (role ? [{ role }] : []) }) }),
    insert: () => ({ values }),
  };
  return { db, values };
}

describe('PlatformAuditService', () => {
  it('records the actor with the role they had at that moment', async () => {
    const { db, values } = fakeDb('admin');
    await new PlatformAuditService(db as never).record({ actorId: 'a1', action: 'user.role_changed', target: { type: 'user', id: 'u1' }, before: { role: 'guest' }, after: { role: 'staff' } });
    expect(values.mock.calls[0][0]).toMatchObject({ actorUserId: 'a1', actorRole: 'admin', action: 'user.role_changed', targetType: 'user', targetId: 'u1', before: { role: 'guest' }, after: { role: 'staff' }, note: '' });
  });

  it('writes into the given transaction; no actor means the system', async () => {
    const own = fakeDb();
    const tx = fakeDb();
    await new PlatformAuditService(own.db as never).record({ action: 'crm.reconciled', target: { type: 'crm' } }, tx.db as never);
    expect(own.values).not.toHaveBeenCalled();
    expect(tx.values.mock.calls[0][0]).toMatchObject({ actorUserId: null, actorRole: 'system', targetId: '', before: null, after: null });
  });
});
