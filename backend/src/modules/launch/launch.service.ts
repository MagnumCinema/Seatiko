import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Env } from '../../config/env.schema.js';
import { badRequest, notFound } from '../../core/errors/domain-error.js';
import { Mailer } from '../../integrations/messaging/mailer.js';
import { LaunchRepository } from './launch.repository.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

@Injectable()
export class LaunchService {
  constructor(
    private readonly repo: LaunchRepository,
    private readonly mailer: Mailer,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * Subscribe an e-mail (or a signed-in user) to a coming-soon city's launch
   * (BACKEND_TASKS №72). Idempotent for the same address. Delivery goes through
   * the platform Mailer (outbound_messages / SMTP).
   */
  async subscribe(cityId: string, input: { email?: string; userId?: string; userEmail?: string }) {
    const city = await this.repo.getCity(cityId);
    if (!city) throw notFound('city_not_found');
    if (city.available) throw badRequest('city_already_available');

    const email = (input.email || input.userEmail || '').trim().toLowerCase();
    if (!email || !EMAIL_RE.test(email) || email.length > 320) throw badRequest('invalid_email');

    const existing = await this.repo.findActive(cityId, email);
    if (existing) {
      return { subscription: { id: existing.id, city_id: cityId, email, status: 'already_subscribed' as const } };
    }

    const unsubToken = randomBytes(24).toString('hex');
    const row = await this.repo.insert({
      id: randomUUID(),
      cityId,
      email,
      userId: input.userId || null,
      unsubToken,
      createdAt: new Date().toISOString(),
      notifiedAt: null,
    });

    const base = this.config.get('PUBLIC_SITE_URL', { infer: true }) || 'http://localhost';
    const unsubUrl = `${base.replace(/\/$/, '')}/api/v1/launch-subscriptions/${unsubToken}/unsubscribe`;
    const cityName = city.name.ru || city.name.ro || city.name.en || city.slug;
    await this.mailer.send({
      to: email,
      kind: 'launch_subscription',
      subject: `Seatiko · ${cityName}`,
      text: [
        `Вы подписались на уведомление о запуске Seatiko в городе ${cityName}.`,
        `Мы напишем, когда появится онлайн-бронь.`,
        '',
        `Отписаться: ${unsubUrl}`,
      ].join('\n'),
      userId: input.userId,
    });

    return { subscription: { id: row.id, city_id: cityId, email, status: 'subscribed' as const } };
  }

  async unsubscribe(token: string) {
    if (!token || token.length < 16) throw badRequest('invalid_token');
    const ok = await this.repo.deleteByToken(token);
    if (!ok) throw notFound('subscription_not_found');
    return { status: 'unsubscribed' as const };
  }
}
