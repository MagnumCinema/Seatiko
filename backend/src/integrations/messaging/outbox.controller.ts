import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { Roles } from '../../core/auth/auth.decorators.js';
import { badRequest } from '../../core/errors/domain-error.js';
import { formatDbTime } from '../../core/time/time.js';
import { type OutboundMessage, OutboxRepository } from './outbox.repository.js';

const query = z.object({
  channel: z.enum(['email', 'sms', 'push'], 'invalid_channel').optional(),
  recipient: z.string().max(320).optional(),
  kind: z.string().max(64).optional(),
  limit: z.coerce.number('invalid_limit').int('invalid_limit').min(1, 'invalid_limit').max(200, 'invalid_limit').default(50),
  cursor: z.string().max(200).optional(),
});

const encodeCursor = (m: OutboundMessage) => Buffer.from(`${m.createdAt}|${m.id}`).toString('base64url');

function decodeCursor(raw: string): { at: string; id: string } {
  const [at, id] = Buffer.from(raw, 'base64url').toString('utf8').split('|');
  if (!id || !/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(\.\d{1,6})?([+-]\d\d(:?\d\d)?|Z)$/.test(at ?? '')) throw badRequest('invalid_cursor');
  return { at, id };
}

export function presentMessage(m: OutboundMessage) {
  return {
    id: m.id,
    channel: m.channel,
    kind: m.kind,
    recipient: m.recipient,
    ...(m.userId ? { user_id: m.userId } : {}),
    subject: m.subject,
    body: m.body,
    transport: m.transport,
    status: m.status,
    ...(m.error ? { error: m.error } : {}),
    created_at: formatDbTime(m.createdAt),
    ...(m.sentAt ? { sent_at: formatDbTime(m.sentAt) } : {}),
  };
}

/** What the platform sent (or, in development, would have sent): email, later SMS and push. */
@Roles('admin')
@Controller('api/v1/admin/outbox')
export class OutboxController {
  constructor(private readonly outbox: OutboxRepository) {}

  @Get()
  async list(@Query({ schema: query }) q: z.infer<typeof query>) {
    const rows = await this.outbox.list({ ...q, after: q.cursor ? decodeCursor(q.cursor) : undefined, limit: q.limit + 1 });
    const page = rows.slice(0, q.limit);
    return { messages: page.map(presentMessage), ...(rows.length > q.limit ? { next_cursor: encodeCursor(page[page.length - 1]) } : {}) };
  }
}
