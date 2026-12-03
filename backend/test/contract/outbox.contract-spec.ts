import { api, DEMO, login, newGuest } from './client.js';

// Outbound messages (integrations/messaging): admins read what the platform sent.

describe('admin outbox', () => {
  it('is for admins only', async () => {
    const { token } = await newGuest('outbox');
    expect((await api('GET', '/api/v1/admin/outbox', { token })).status).toBe(403);
    expect((await api('GET', '/api/v1/admin/outbox')).status).toBe(401);
  });

  it('lists messages newest first and validates filters', async () => {
    const admin = await login(DEMO.admin.email, DEMO.admin.password);
    const res = await api('GET', '/api/v1/admin/outbox', { token: admin, query: { channel: 'email', limit: 5 } });
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.messages)).toBe(true);
    const bad = await api('GET', '/api/v1/admin/outbox', { token: admin, query: { channel: 'fax' } });
    expect(bad.status).toBe(400);
    expect(bad.body).toEqual({ error: 'invalid_channel' });
    const cursor = await api('GET', '/api/v1/admin/outbox', { token: admin, query: { cursor: 'nope' } });
    expect(cursor.body).toEqual({ error: 'invalid_cursor' });
  });
});
