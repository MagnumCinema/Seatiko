import { describe, expect, it, vi } from 'vitest';
import { OutboxPushSender, type OutgoingPush, WebPushSender } from './push-sender.js';
import { HttpSmsSender, OutboxSmsSender } from './sms-sender.js';

const clock = { now: () => new Date('2026-12-03T10:00:00Z') };
const sms = { to: '+37369123456', text: 'Oliva: ваш стол готов, стол 5.', kind: 'waitlist_ready', userId: 'u1' };
const push: OutgoingPush = {
  target: { id: 'sub1', endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: 'key', auth: 'auth' },
  payload: { kind: 'WAITER_CALL', venue_id: 'v1', title: 'Стол 5 зовёт официанта', url: '/staff?venue=v1&tab=calls' },
  userId: 'u1',
};

function outbox() {
  return { insert: vi.fn().mockResolvedValue('m1'), finish: vi.fn(), list: vi.fn() };
}

describe('OutboxSmsSender (development)', () => {
  it('stores the text for GET /admin/outbox and sends nothing', async () => {
    const repo = outbox();
    expect(await new OutboxSmsSender(repo as never, clock as never).send(sms)).toEqual({ id: 'm1', status: 'LOGGED', transport: 'outbox' });
    expect(repo.insert.mock.calls[0][0]).toMatchObject({ channel: 'sms', kind: 'waitlist_ready', recipient: '+37369123456', userId: 'u1', body: sms.text, status: 'LOGGED' });
  });
});

describe('HttpSmsSender', () => {
  const config = { url: 'https://sms.example.md/send', token: 't0ken', from: 'Seatiko' };

  it('posts the message with the outbox id as the reference', async () => {
    const repo = outbox();
    const fetchFn = vi.fn().mockResolvedValue(new Response('{}', { status: 202 }));
    const receipt = await new HttpSmsSender(repo as never, clock as never, config, fetchFn as never).send(sms);
    expect(receipt).toEqual({ id: 'm1', status: 'SENT', transport: 'http' });
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe(config.url);
    expect(init.headers).toMatchObject({ Authorization: 'Bearer t0ken', 'Content-Type': 'application/json' });
    expect(JSON.parse(init.body)).toEqual({ from: 'Seatiko', to: sms.to, text: sms.text, reference: 'm1' });
    expect(repo.finish).toHaveBeenCalledWith('m1', expect.objectContaining({ status: 'SENT' }));
  });

  it('a refused or failed request is recorded, never thrown', async () => {
    const repo = outbox();
    const refused = vi.fn().mockResolvedValue(new Response('no', { status: 401 }));
    expect((await new HttpSmsSender(repo as never, clock as never, config, refused as never).send(sms)).status).toBe('FAILED');
    expect(repo.finish).toHaveBeenLastCalledWith('m1', { status: 'FAILED', error: 'gateway answered 401' });
    const down = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    expect((await new HttpSmsSender(repo as never, clock as never, { url: config.url, from: 'S' }, down as never).send(sms)).status).toBe('FAILED');
    expect(down.mock.calls[0][1].headers).not.toHaveProperty('Authorization');
  });
});

describe('OutboxPushSender (development)', () => {
  it('stores the payload, recipient = the subscription', async () => {
    const repo = outbox();
    const sender = new OutboxPushSender(repo as never, clock as never);
    expect(sender.publicKey).toBe('');
    expect((await sender.send(push)).status).toBe('LOGGED');
    expect(repo.insert.mock.calls[0][0]).toMatchObject({ channel: 'push', kind: 'WAITER_CALL', recipient: 'sub1', subject: push.payload.title, body: JSON.stringify(push.payload) });
  });
});

describe('WebPushSender', () => {
  const vapid = { publicKey: 'pub', privateKey: 'priv', subject: 'mailto:no-reply@seatiko.md' };

  it('delivers with the VAPID keys', async () => {
    const repo = outbox();
    const client = { sendNotification: vi.fn().mockResolvedValue({ statusCode: 201 }) };
    const sender = new WebPushSender(repo as never, clock as never, vapid, client as never);
    expect(sender.publicKey).toBe('pub');
    expect((await sender.send(push)).status).toBe('SENT');
    const [target, body, options] = client.sendNotification.mock.calls[0];
    expect(target).toEqual({ endpoint: push.target.endpoint, keys: { p256dh: 'key', auth: 'auth' } });
    expect(JSON.parse(body)).toEqual(push.payload);
    expect(options).toMatchObject({ vapidDetails: vapid, urgency: 'high' });
  });

  it('an unsubscribed browser (410) is GONE, other errors FAILED', async () => {
    const repo = outbox();
    const gone = { sendNotification: vi.fn().mockRejectedValue(Object.assign(new Error('expired'), { statusCode: 410 })) };
    expect((await new WebPushSender(repo as never, clock as never, vapid, gone as never).send(push)).status).toBe('GONE');
    expect(repo.finish).toHaveBeenLastCalledWith('m1', { status: 'FAILED', error: 'gone' });
    const broken = { sendNotification: vi.fn().mockRejectedValue(Object.assign(new Error('server error'), { statusCode: 500 })) };
    expect((await new WebPushSender(repo as never, clock as never, vapid, broken as never).send(push)).status).toBe('FAILED');
  });
});
