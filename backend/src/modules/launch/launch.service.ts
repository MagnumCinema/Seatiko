import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Env } from '../../config/env.schema.js';
import { badRequest, notFound } from '../../core/errors/domain-error.js';
import { Clock } from '../../core/time/time.js';
import { Mailer } from '../../integrations/messaging/mailer.js';
import { cityLaunchMail } from './city-launch-mail.js';
import { LaunchRepository } from './launch.repository.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

@Injectable()
export class LaunchService {
  private readonly logger = new Logger(LaunchService.name);
  private readonly siteUrl: string;

  constructor(
    private readonly repo: LaunchRepository,
    private readonly mailer: Mailer,
    private readonly clock: Clock,
    private readonly config: ConfigService<Env, true>,
  ) {
    this.siteUrl = (config.get('PUBLIC_SITE_URL', { infer: true }) || 'http://localhost').replace(/\/+$/, '');
  }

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

    const unsubUrl = this.unsubUrl(unsubToken);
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

  /**
   * Flip `cities.available`. When turning a city on, email every pending subscriber once
   * (kind `city_launch`, RU/EN/RO by linked account locale) and set `notified_at`.
   */
  async setAvailable(cityId: string, available: boolean) {
    const city = await this.repo.getCity(cityId);
    if (!city) throw notFound('city_not_found');

    const flipped = city.available !== available ? await this.repo.setAvailable(cityId, available) : false;
    const current = (await this.repo.getCity(cityId)) ?? { ...city, available };

    let notified = 0;
    if (available) notified = await this.notifyPending(current);

    return {
      city: {
        id: current.id,
        slug: current.slug,
        name: current.name,
        available: current.available,
        country: current.country,
      },
      flipped,
      notified,
    };
  }

  /** Send the launch mail to every subscriber still waiting for this city. */
  private async notifyPending(city: { id: string; name: { ru: string; en: string; ro: string }; slug: string }): Promise<number> {
    const pending = await this.repo.listPending(city.id);
    if (!pending.length) return 0;

    const locales = await this.repo.localesByUserIds(pending.map((s) => s.userId ?? ''));
    const at = this.clock.now().toISOString();
    let sent = 0;

    for (const sub of pending) {
      const locale = (sub.userId && locales.get(sub.userId)) || 'ru';
      const unsubUrl = this.unsubUrl(sub.unsubToken);
      const mail = cityLaunchMail({ locale, name: city.name, siteUrl: this.siteUrl, unsubUrl });
      let ok = false;
      try {
        const receipt = await this.mailer.send({
          to: sub.email,
          kind: 'city_launch',
          subject: mail.subject,
          text: mail.text,
          ...(sub.userId ? { userId: sub.userId } : {}),
        });
        ok = receipt.status !== 'FAILED';
        if (!ok) this.logger.warn(`city_launch mail to ${sub.email} returned FAILED`);
      } catch (error) {
        this.logger.warn(`city_launch mail to ${sub.email} failed: ${String(error)}`);
      }
      if (!ok) continue;
      await this.repo.markNotified(sub.id, at);
      sent += 1;
    }
    return sent;
  }

  private unsubUrl(token: string) {
    return `${this.siteUrl}/api/v1/launch-subscriptions/${token}/unsubscribe`;
  }
}
