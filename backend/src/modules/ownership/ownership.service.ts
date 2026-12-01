import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors/domain-error.js';
import { Clock, formatDbTime } from '../../core/time/time.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { VenueRolesService } from '../venue-roles/venue-roles.service.js';
import { type ApplicationRow, OwnershipRepository, type Person, type TransferRow, type Tx, type UserRow } from './ownership.repository.js';

export type OfferInput = { email: string; keep_role?: string };

const nameOf = (u: Pick<UserRow, 'displayName' | 'firstName' | 'lastName' | 'email'>) =>
  u.displayName.trim() || `${u.firstName} ${u.lastName}`.trim() || u.email;

/** How the application journal names who acted (the feed shows `restaurant` as the owner). */
const journalRole = (u: Pick<UserRow, 'role'> | undefined) => (u?.role === 'admin' ? 'admin' : 'restaurant');

const isUniqueViolation = (error: unknown) => (error as { code?: string; cause?: { code?: string } })?.code === '23505' || (error as { cause?: { code?: string } })?.cause?.code === '23505';

/**
 * Handing a venue over (BACKEND_TASKS №21): the owner (or an admin) offers it to an existing account;
 * the recipient accepts or declines. On acceptance the recipient owns the application and its venue,
 * and the previous owner leaves or stays in the team with the role chosen in the offer (co_owner…).
 */
@Injectable()
export class OwnershipService {
  constructor(
    private readonly repo: OwnershipRepository,
    private readonly roles: VenueRolesService,
    private readonly notifications: NotificationsService,
    private readonly clock: Clock,
  ) {}

  private now() {
    return this.clock.now().toISOString();
  }

  /** The application, when the user owns it or is an admin; a co-owner may not hand it over. */
  private async ownerOrAdmin(userId: string, applicationId: string): Promise<{ app: ApplicationRow; actor: UserRow }> {
    const app = await this.repo.application(applicationId);
    if (!app) throw notFound('not_found');
    const actor = await this.repo.user(userId);
    if (!actor || (app.ownerUserId !== userId && actor.role !== 'admin')) throw forbidden('owner_only');
    return { app, actor };
  }

  private async present(rows: TransferRow[]) {
    const people = await this.repo.people(rows.flatMap((t) => [t.fromUserId, t.toUserId]));
    const apps = new Map((await this.repo.applicationsByIds(rows.map((t) => t.applicationId))).map((a) => [a.id, a]));
    const person = (id: string, email = ''): Person => people.get(id) ?? { id, name: email, email };
    return rows.map((t) => {
      const app = apps.get(t.applicationId);
      return {
        id: t.id,
        application_id: t.applicationId,
        application_name: app?.name ?? { ru: '', en: '', ro: '' },
        ...(app?.venueId ? { venue_id: app.venueId } : {}),
        from: person(t.fromUserId),
        to: person(t.toUserId, t.toEmail),
        keep_role: t.keepRole,
        status: t.status,
        created_at: formatDbTime(t.createdAt),
        ...(t.decidedAt ? { decided_at: formatDbTime(t.decidedAt) } : {}),
      };
    });
  }

  private async presentOne(row: TransferRow) {
    return (await this.present([row]))[0];
  }

  async offer(userId: string, applicationId: string, input: OfferInput) {
    const { app, actor } = await this.ownerOrAdmin(userId, applicationId);
    const email = input.email.trim().toLowerCase();
    if (!email) throw badRequest('email_required');
    // Only an existing account: the owner sees whom they hand the venue to, and an email alone proves nothing.
    const to = await this.repo.userByEmail(email);
    if (!to) throw notFound('user_not_found');
    if (to.id === app.ownerUserId) throw badRequest('already_owner');
    const venueId = app.venueId || app.id;
    const keepRole = input.keep_role?.trim() ? await this.roles.resolveKey(venueId, input.keep_role) : '';
    if (await this.repo.pendingOf(applicationId)) throw conflict('transfer_pending');
    const from = await this.repo.user(app.ownerUserId);
    const at = this.now();
    let publish: () => void = () => {};
    let row: TransferRow;
    try {
      row = await this.repo.transaction(async (tx) => {
        const created = await this.repo.insert(
          { id: randomUUID(), applicationId, fromUserId: app.ownerUserId, toUserId: to.id, toEmail: email, keepRole, status: 'PENDING', createdBy: userId, createdAt: at },
          tx,
        );
        await this.repo.journal(tx, {
          applicationId,
          actorId: userId,
          actorRole: journalRole(actor),
          action: 'OWNERSHIP_TRANSFER_OFFERED',
          changes: [{ field: 'owner', before: from ? nameOf(from) : '', after: nameOf(to) }],
          at,
        });
        publish = await this.notifications.notify('OWNERSHIP_TRANSFER_OFFERED', [to.id], { venueId }, tx);
        return created;
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict('transfer_pending');
      throw error;
    }
    publish();
    return this.presentOne(row);
  }

  async list(userId: string, applicationId: string) {
    await this.ownerOrAdmin(userId, applicationId);
    return this.present(await this.repo.ofApplication(applicationId));
  }

  async cancel(userId: string, applicationId: string, transferId: string) {
    const { app, actor } = await this.ownerOrAdmin(userId, applicationId);
    let publish: () => void = () => {};
    const row = await this.repo.transaction(async (tx) => {
      const t = await this.repo.lock(tx, transferId);
      if (!t || t.applicationId !== applicationId) throw notFound('not_found');
      if (t.status !== 'PENDING') throw conflict('not_pending');
      const at = this.now();
      const updated = await this.repo.decide(tx, t.id, 'CANCELLED', at);
      await this.repo.journal(tx, { applicationId, actorId: userId, actorRole: journalRole(actor), action: 'OWNERSHIP_TRANSFER_CANCELLED', at });
      publish = await this.notifications.notify('OWNERSHIP_TRANSFER_CANCELLED', [t.toUserId], { venueId: app.venueId || app.id }, tx);
      return updated;
    });
    publish();
    return this.presentOne(row);
  }

  /** Offers waiting for the signed-in user. */
  async incoming(userId: string) {
    return this.present(await this.repo.incoming(userId));
  }

  private async lockIncoming(tx: Tx, userId: string, transferId: string): Promise<TransferRow> {
    const t = await this.repo.lock(tx, transferId);
    if (!t || t.toUserId !== userId) throw notFound('not_found');
    if (t.status !== 'PENDING') throw conflict('not_pending');
    return t;
  }

  async decline(userId: string, transferId: string) {
    let publish: () => void = () => {};
    const row = await this.repo.transaction(async (tx) => {
      const t = await this.lockIncoming(tx, userId, transferId);
      const app = await this.repo.application(t.applicationId, tx);
      const at = this.now();
      const updated = await this.repo.decide(tx, t.id, 'DECLINED', at);
      const me = await this.repo.user(userId, tx);
      await this.repo.journal(tx, { applicationId: t.applicationId, actorId: userId, actorRole: me?.role === 'admin' ? 'admin' : 'guest', action: 'OWNERSHIP_TRANSFER_DECLINED', at });
      publish = await this.notifications.notify('OWNERSHIP_TRANSFER_DECLINED', [t.fromUserId, t.createdBy], { venueId: app?.venueId || t.applicationId }, tx);
      return updated;
    });
    publish();
    return this.presentOne(row);
  }

  /** The recipient takes the venue over; everything changes in one transaction. */
  async accept(userId: string, transferId: string) {
    let publish: () => void = () => {};
    const row = await this.repo.transaction(async (tx) => {
      const t = await this.lockIncoming(tx, userId, transferId);
      const app = await this.repo.lockApplication(tx, t.applicationId);
      if (!app) throw notFound('not_found');
      // The venue changed hands in the meantime: this offer is no longer the owner's to make.
      if (app.ownerUserId !== t.fromUserId) throw conflict('transfer_stale');
      const to = (await this.repo.user(userId, tx))!;
      const from = await this.repo.user(t.fromUserId, tx);
      const venueIds = [app.id, ...(app.venueId ? [app.venueId] : [])];
      const venueId = app.venueId || app.id;
      const at = this.now();

      await this.repo.setOwner(tx, app.id, to.id, at);
      if (to.role === 'guest' || to.role === 'staff') await this.repo.setRole(tx, to.id, 'restaurant', at);
      // An owner needs no membership of their own venue.
      await this.repo.removeMembership(tx, venueIds, to.id);
      if (from) {
        await this.repo.removeMembership(tx, venueIds, from.id);
        if (t.keepRole) await this.repo.addMember(tx, venueId, from, t.keepRole, at);
        if (from.role !== 'admin' && !(await this.repo.ownsOther(tx, from.id, app.id))) {
          const staff = Boolean(t.keepRole) || (await this.repo.staffElsewhere(tx, from.id, venueIds));
          await this.repo.setRole(tx, from.id, staff ? 'staff' : 'guest', at);
        }
      }
      const updated = await this.repo.decide(tx, t.id, 'ACCEPTED', at);
      await this.repo.journal(tx, {
        applicationId: app.id,
        actorId: to.id,
        actorRole: 'restaurant',
        action: 'OWNERSHIP_TRANSFERRED',
        changes: [
          { field: 'owner', before: from ? nameOf(from) : '', after: nameOf(to) },
          ...(t.keepRole ? [{ field: 'previous_owner_role', before: null, after: t.keepRole }] : []),
        ],
        at,
      });
      publish = await this.notifications.notify('OWNERSHIP_TRANSFER_ACCEPTED', [t.fromUserId, t.createdBy].filter((id) => id !== to.id), { venueId }, tx);
      return updated;
    });
    publish();
    return this.presentOne(row);
  }
}
