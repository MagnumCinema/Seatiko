import { describe, expect, it, vi } from 'vitest';
import { OutboxController } from './outbox.controller.js';
import { OutboxMailer } from './outbox-mailer.js';
import { SmtpMailer } from './smtp-mailer.js';

const clock = { now: () => new Date('2026-12-03T10:00:00Z') };
const mail = { to: ' Ada@Example.md ', subject: 'Reset', text: 'https://seatiko.md/reset-password?token=secret', kind: 'password_reset', userId: 'u1', sensitive: true };

function outbox() {
  return { insert: vi.fn().mockResolvedValue('m1'), finish: vi.fn(), list: vi.fn() };
}

describe('OutboxMailer (development)', () => {
  it('stores the message with its link and delivers nothing', async () => {
    const repo = outbox();
    const receipt = await new OutboxMailer(repo as never, clock as never, false).send(mail);
    expect(receipt).toEqual({ id: 'm1', status: 'LOGGED', transport: 'outbox' });
    expect(repo.insert.mock.calls[0][0]).toMatchObject({ channel: 'email', kind: 'password_reset', recipient: 'ada@example.md', userId: 'u1', body: mail.text, status: 'LOGGED' });
  });

  it('keeps no one-time link in production', async () => {
    const repo = outbox();
    await new OutboxMailer(repo as never, clock as never, true).send(mail);
    expect(repo.insert.mock.calls[0][0].body).toBe('');
    await new OutboxMailer(repo as never, clock as never, true).send({ ...mail, sensitive: false });
    expect(repo.insert.mock.calls[1][0].body).toBe(mail.text);
  });
});

describe('SmtpMailer', () => {
  it('records the send, then marks it SENT; sensitive bodies are not stored', async () => {
    const repo = outbox();
    const nest = { send: vi.fn().mockResolvedValue({ messageId: '<x@y>' }) };
    const receipt = await new SmtpMailer(repo as never, clock as never, nest as never).send(mail);
    expect(receipt.status).toBe('SENT');
    expect(repo.insert.mock.calls[0][0]).toMatchObject({ body: '', transport: 'smtp' });
    expect(nest.send.mock.calls[0][0]).toMatchObject({ to: mail.to, subject: 'Reset', text: mail.text, idempotencyKey: 'm1' });
    expect(repo.finish).toHaveBeenCalledWith('m1', expect.objectContaining({ status: 'SENT' }));
  });

  it('a failed delivery is recorded and reported, never thrown', async () => {
    const repo = outbox();
    const nest = { send: vi.fn().mockRejectedValue(new Error('535 auth failed')) };
    const receipt = await new SmtpMailer(repo as never, clock as never, nest as never).send(mail);
    expect(receipt.status).toBe('FAILED');
    expect(repo.finish).toHaveBeenCalledWith('m1', { status: 'FAILED', error: '535 auth failed' });
  });

  it('never tries an address under .invalid (no email from Telegram / Apple, erased accounts)', async () => {
    const repo = outbox();
    const nest = { send: vi.fn() };
    const receipt = await new SmtpMailer(repo as never, clock as never, nest as never).send({ ...mail, to: 'telegram-3f2a@no-email.invalid' });
    expect(receipt.status).toBe('FAILED');
    expect(nest.send).not.toHaveBeenCalled();
    expect(repo.finish).toHaveBeenCalledWith('m1', { status: 'FAILED', error: 'undeliverable_address' });
  });
});

describe('GET /admin/outbox', () => {
  const row = (id: string) => ({ id, channel: 'email', kind: 'k', recipient: 'a@b.md', userId: null, subject: 's', body: 'b', transport: 'outbox', status: 'LOGGED', error: '', createdAt: '2026-12-03 10:00:00.123456+00', sentAt: null });

  it('pages newest first with a cursor', async () => {
    const repo = outbox();
    repo.list.mockResolvedValueOnce([row('3'), row('2'), row('1')]);
    const controller = new OutboxController(repo as never);
    const first = await controller.list({ limit: 2 });
    expect(first.messages.map((m) => m.id)).toEqual(['3', '2']);
    expect(first.messages[0]).toMatchObject({ created_at: '2026-12-03T10:00:00.123456Z' });
    expect(first.messages[0]).not.toHaveProperty('user_id');
    repo.list.mockResolvedValueOnce([row('1')]);
    const second = await controller.list({ limit: 2, cursor: first.next_cursor });
    expect(repo.list.mock.calls[1][0].after).toEqual({ at: '2026-12-03 10:00:00.123456+00', id: '2' });
    expect(second).not.toHaveProperty('next_cursor');
  });

  it('refuses a forged cursor', async () => {
    await expect(new OutboxController(outbox() as never).list({ limit: 2, cursor: 'nope' })).rejects.toMatchObject({ code: 'invalid_cursor' });
  });
});
