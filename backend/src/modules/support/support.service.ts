import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { badRequest, forbidden, notFound } from '../../core/errors/domain-error.js';
import { Clock, formatDbTime } from '../../core/time/time.js';
import type { SupportInput } from './domain/support-rules.js';
import { SupportRepository, type SupportRow } from './support.repository.js';

export function presentSupport(r: SupportRow) {
  return {
    id: r.id,
    topic: r.topic,
    message: r.message,
    status: r.status,
    email: r.email,
    venue_id: r.venueId ?? undefined,
    reservation_id: r.reservationId ?? undefined,
    created_at: formatDbTime(r.createdAt),
    resolved_at: r.resolvedAt ? formatDbTime(r.resolvedAt) : undefined,
  };
}

/** Requests to Seatiko support (TWENTY_PLAN T4); the team answers and sets the status in the CRM. */
@Injectable()
export class SupportService {
  constructor(
    private readonly repo: SupportRepository,
    private readonly clock: Clock,
  ) {}

  /** `userId` empty: a visitor, whose e-mail comes with the request. */
  async create(userId: string, input: SupportInput) {
    let email = input.email ?? '';
    let name = input.name ?? '';
    if (userId) {
      const account = await this.repo.account(userId);
      if (!account) throw notFound('not_found');
      email = account.email;
      name = account.name;
    }
    let venueId = input.venue_id || null;
    const reservationId = input.reservation_id || null;
    if (reservationId) {
      const r = await this.repo.reservationOf(reservationId);
      // Only one's own booking: the team must not be pointed at a stranger's.
      if (!r) throw notFound('reservation_not_found');
      if (r.userId !== userId) throw forbidden('forbidden');
      venueId ??= r.venueId;
    }
    if (venueId && !(await this.repo.venueExists(venueId))) throw badRequest('venue_not_found');
    const now = this.clock.now().toISOString();
    const row = await this.repo.insert({
      id: randomUUID(),
      userId: userId || null,
      email,
      name,
      topic: input.topic,
      message: input.message,
      venueId,
      reservationId,
      pageUrl: input.page_url ?? '',
      locale: input.locale ?? 'ru',
      createdAt: now,
      updatedAt: now,
    });
    return presentSupport(row);
  }

  async mine(userId: string) {
    return (await this.repo.mine(userId)).map(presentSupport);
  }

  async all() {
    return (await this.repo.all()).map(presentSupport);
  }
}
