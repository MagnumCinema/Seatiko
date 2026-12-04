import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema.js';
import { badRequest, forbidden, unauthorized, unavailable } from '../../core/errors/domain-error.js';
import { ApplicationsService } from '../applications/applications.service.js';
import { ReservationsService } from '../reservations/reservations.service.js';
import { CrmRepository } from './crm.repository.js';
import { actorEmails, crmActionBody, type CrmActionBody, seatikoEmailOf } from './domain/crm-actions.js';
import { verifyWebhook } from './domain/webhook-signature.js';

/**
 * Decisions the team makes with the buttons of the Seatiko Twenty app (TWENTY_PLAN T3): moderation of
 * applications and profile changes, and the venue's booking actions. Each request is signed with
 * TWENTY_ACTIONS_SECRET (`${timestamp}:${body}`, HMAC-SHA256) and runs as the Seatiko admin with the
 * clicking member's email, through the same services as /admin — journal and notifications included.
 */
@Injectable()
export class CrmActionsService {
  private readonly secret: string;
  private readonly actors: Map<string, string>;

  constructor(
    private readonly repo: CrmRepository,
    private readonly apps: ApplicationsService,
    private readonly reservations: ReservationsService,
    config: ConfigService<Env, true>,
  ) {
    this.secret = config.get('TWENTY_ACTIONS_SECRET', { infer: true }) ?? '';
    this.actors = actorEmails(config.get('TWENTY_ACTOR_EMAILS', { infer: true }));
  }

  async run(raw: Buffer, signature: string, timestamp: string) {
    if (!this.secret) throw unavailable('crm_actions_disabled');
    if (verifyWebhook(this.secret, timestamp, signature, raw)) throw unauthorized('invalid_signature');
    let json: unknown;
    try {
      json = JSON.parse(raw.toString('utf8'));
    } catch {
      throw badRequest('invalid_body');
    }
    const parsed = crmActionBody.safeParse(json);
    if (!parsed.success) throw badRequest(parsed.error.issues[0]?.message === 'reason_required' ? 'reason_required' : 'invalid_action');
    const adminId = await this.repo.adminByEmail(seatikoEmailOf(parsed.data.actor_email, this.actors));
    if (!adminId) throw forbidden('actor_not_admin');
    return { action: parsed.data.action, result: await this.dispatch(adminId, parsed.data) };
  }

  private dispatch(adminId: string, { action, id, reason }: CrmActionBody) {
    switch (action) {
      case 'application.take':
        return this.apps.review(adminId, id, 'UNDER_REVIEW');
      case 'application.approve':
        return this.apps.review(adminId, id, 'APPROVED');
      case 'application.reject':
        return this.apps.review(adminId, id, 'REJECTED', reason);
      case 'application.publish':
        return this.apps.publish(adminId, id);
      case 'change.approve':
        return this.apps.reviewChange(adminId, id, 'APPROVED', reason);
      case 'change.reject':
        return this.apps.reviewChange(adminId, id, 'REJECTED', reason);
      case 'reservation.confirm':
        return this.reservations.confirmByVenue(adminId, id);
      case 'reservation.decline':
        return this.reservations.declineByVenue(adminId, id, reason);
      case 'reservation.cancel':
        return this.reservations.cancelByVenue(adminId, id, reason);
      case 'reservation.seat':
        return this.reservations.seatByVenue(adminId, id);
      case 'reservation.no_show':
        return this.reservations.noShowByVenue(adminId, id);
      case 'support.reply':
        return Promise.resolve({ allowed: true });
    }
  }
}
