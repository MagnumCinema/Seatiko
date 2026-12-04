import type { ConfigService } from '@nestjs/config';
import type { EventEmitter2 } from '@nestjs/event-emitter';
import type { Env } from '../../config/env.schema.js';
import { DomainError } from '../../core/errors/domain-error.js';
import type { Clock } from '../../core/time/time.js';
import type { Mailer } from '../../integrations/messaging/mailer.js';
import type { AccountsService } from '../accounts/accounts.service.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import type { PlatformAuditService } from '../platform-audit/platform-audit.js';
import type { VenueActivityService } from '../venue-activity/venue-activity.js';
import type { VenueAccessService } from '../venue-access/venue-access.service.js';
import type { VenueRolesService } from '../venue-roles/venue-roles.service.js';
import { hashInviteToken } from './domain/join-tokens.js';
import type { MemberRow, StaffTeamRepository } from './staff-team.repository.js';
import { StaffTeamService } from './staff-team.service.js';

type User = { id: string; email: string; role: string; displayName: string; firstName: string; lastName: string; locale: string };

/** One venue, its owner and a known account, all in memory; the clock moves with `at`. */
function setup() {
  let now = new Date('2026-12-01T10:00:00Z');
  const users: User[] = [
    { id: 'owner', email: 'owner@seatiko.test', role: 'restaurant', displayName: 'Elena Owner', firstName: 'Elena', lastName: 'Owner', locale: 'ru' },
    { id: 'ana', email: 'ana@seatiko.test', role: 'guest', displayName: 'Ana Rusu', firstName: 'Ana', lastName: 'Rusu', locale: 'ro' },
  ];
  const members: MemberRow[] = [];
  const makeStaff = vi.fn(async (userId: string) => {
    const u = users.find((x) => x.id === userId)!;
    if (u.role === 'guest') u.role = 'staff';
  });
  const confirmEmail = vi.fn(async () => {});
  const repo = {
    memberByEmail: async (venueId: string, email: string) => members.find((m) => m.venueId === venueId && m.email === email.toLowerCase()),
    userByEmail: async (email: string) => users.find((u) => u.email === email.toLowerCase()),
    user: async (id: string) => users.find((u) => u.id === id),
    member: async (id: string) => members.find((m) => m.id === id),
    memberByInviteHash: async (hash: string) => members.find((m) => m.inviteTokenHash === hash),
    membershipsOf: async (u: User) => members.filter((m) => m.userId === u.id || m.email === u.email),
    insertMember: async (row: MemberRow) => {
      const m = { userId: '', name: '', phone: '', onShift: false, onShiftSince: null, inviteTokenHash: '', invitedAt: null, inviteExpiresAt: null, invitedBy: '', acceptedAt: null, ...row } as MemberRow;
      members.push(m);
      return m;
    },
    updateMember: async (id: string, patch: Partial<MemberRow>) => Object.assign(members.find((m) => m.id === id)!, patch),
    makeStaff,
    confirmEmail,
    venueName: async () => ({ ru: 'Олива', en: 'Oliva', ro: 'Oliva' }),
  } as unknown as StaffTeamRepository;
  const access = {
    requireStanding: async () => ({ venueId: 'venue-1', role: 'owner', permissions: new Set<string>() }),
    usersWith: async () => ['owner'],
  } as unknown as VenueAccessService;
  const roles = {
    resolveKey: async (_v: string, role: string) => role || 'waiter',
    checkGrant: async () => {},
    labels: async () => new Map(),
  } as unknown as VenueRolesService;
  const journal = { log: vi.fn(async () => {}) } as unknown as VenueActivityService;
  const notifications = { send: vi.fn(async () => {}) };
  const mailer = { send: vi.fn(async () => ({ status: 'SENT' })) };
  const audit = { record: vi.fn(async () => {}) };
  const clock = { now: () => now } as Clock;
  const config = { get: (key: string) => (key === 'PUBLIC_SITE_URL' ? 'https://seatiko.test' : 'x'.repeat(32)) } as unknown as ConfigService<Env, true>;
  const service = new StaffTeamService(
    repo,
    access,
    roles,
    journal,
    notifications as unknown as NotificationsService,
    { emit: vi.fn() } as unknown as EventEmitter2,
    mailer as unknown as Mailer,
    {} as AccountsService,
    audit as unknown as PlatformAuditService,
    clock,
    config,
  );
  /** The token of the last invitation email to an address. */
  const linkTo = (email: string) => {
    const call = mailer.send.mock.calls.filter(([m]: any[]) => m.to === email).at(-1) as any[];
    return /invite=([A-Za-z0-9_-]+)/.exec(call[0].text)![1];
  };
  const at = (iso: string) => (now = new Date(iso));
  return { service, users, members, notifications, mailer, audit, makeStaff, confirmEmail, linkTo, at };
}

const code = async (p: Promise<unknown>) => p.then(() => 'ok', (e: DomainError) => e.code);

describe('staff invitation with consent (BACKEND_TASKS №15)', () => {
  it('an existing account is invited, not added: link by email in its language, a notice in the app', async () => {
    const { service, members, notifications, mailer, makeStaff, linkTo } = setup();
    const staff = await service.invite('owner', 'venue-1', 'Ana@Seatiko.test', '', 'cook');
    expect(staff).toMatchObject({ status: 'INVITED', email: 'ana@seatiko.test', name: 'Ana Rusu', role: 'cook' });
    expect(members[0].userId).toBe('');
    expect(makeStaff).not.toHaveBeenCalled();
    expect(notifications.send).toHaveBeenCalledWith('STAFF_INVITED', ['ana'], { venueId: 'venue-1', staffName: 'Ana Rusu' });
    expect(mailer.send.mock.calls[0][0]).toMatchObject({ to: 'ana@seatiko.test', kind: 'staff_invite', subject: expect.stringContaining('Invitație') });
    expect(hashInviteToken(linkTo('ana@seatiko.test'))).toBe(members[0].inviteTokenHash);
  });

  it('the preview names the venue, the role and who invited', async () => {
    const { service, linkTo } = setup();
    await service.invite('owner', 'venue-1', 'ana@seatiko.test');
    expect(await service.invitePreview(linkTo('ana@seatiko.test'))).toMatchObject({
      venue_name: { ru: 'Олива' },
      role: 'waiter',
      invited_by_name: 'Elena Owner',
      account_exists: true,
      expires_at: expect.stringMatching(/^2026-12-08T10:00:00/),
    });
  });

  it('«Принять» joins, tells the managers and goes to the platform journal', async () => {
    const { service, users, notifications, audit, confirmEmail, linkTo } = setup();
    const invited = await service.invite('owner', 'venue-1', 'ana@seatiko.test');
    const joined = await service.acceptInvite('ana', linkTo('ana@seatiko.test'));
    expect(joined).toMatchObject({ id: invited.id, status: 'ACTIVE', user_id: 'ana', accepted_at: expect.any(String) });
    expect(users[1].role).toBe('staff');
    expect(confirmEmail).toHaveBeenCalledWith('ana', expect.any(String));
    expect(notifications.send).toHaveBeenLastCalledWith('STAFF_INVITE_ACCEPTED', ['owner'], { venueId: 'venue-1', staffName: 'Ana Rusu' });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ actorId: 'ana', action: 'staff.invite_accepted', target: { type: 'staff_member', id: invited.id } }));
    expect(await code(service.acceptInvite('ana', linkTo('ana@seatiko.test')))).toBe('invite_used');
  });

  it('«Отклонить» keeps the person off the team and tells the managers; the owner may invite again', async () => {
    const { service, users, notifications, audit, linkTo, at } = setup();
    const invited = await service.invite('owner', 'venue-1', 'ana@seatiko.test');
    const token = linkTo('ana@seatiko.test');
    expect(await service.declineInvite(token)).toMatchObject({ id: invited.id, status: 'DECLINED' });
    expect(users[1].role).toBe('guest');
    expect(notifications.send).toHaveBeenLastCalledWith('STAFF_INVITE_DECLINED', ['owner'], { venueId: 'venue-1', staffName: 'Ana Rusu' });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ actorId: 'ana', action: 'staff.invite_declined' }));
    expect(await code(service.invitePreview(token))).toBe('invite_declined');
    expect(await code(service.acceptInvite('ana', token))).toBe('invite_declined');

    expect(await code(service.invite('owner', 'venue-1', 'ana@seatiko.test'))).toBe('too_soon');
    at('2026-12-01T10:01:01Z');
    const again = await service.invite('owner', 'venue-1', 'ana@seatiko.test');
    expect(again).toMatchObject({ id: invited.id, status: 'INVITED' });
    // The new link works, the declined one stays dead.
    expect(await code(service.invitePreview(token))).toBe('invite_not_found');
    expect(await code(service.invitePreview(linkTo('ana@seatiko.test')))).toBe('ok');
  });

  it('an expired link can be neither accepted nor declined; «Отправить ещё раз» gives a fresh one', async () => {
    const { service, linkTo, at } = setup();
    const invited = await service.invite('owner', 'venue-1', 'ana@seatiko.test');
    const old = linkTo('ana@seatiko.test');
    at('2026-12-08T09:59:59Z');
    expect(await service.myInvites('ana')).toHaveLength(1);
    at('2026-12-08T10:00:00Z');
    expect(await code(service.invitePreview(old))).toBe('invite_expired');
    expect(await code(service.acceptInvite('ana', old))).toBe('invite_expired');
    expect(await code(service.declineInvite(old))).toBe('invite_expired');
    expect(await code(service.accept('ana', invited.id))).toBe('invite_expired');
    expect(await service.myInvites('ana')).toEqual([]);

    const resent = await service.resendInvite('owner', 'venue-1', invited.id);
    expect(resent.invite_expires_at).toMatch(/^2026-12-15T10:00:00/);
    expect(await code(service.invitePreview(old))).toBe('invite_not_found');
    expect(await service.acceptInvite('ana', linkTo('ana@seatiko.test'))).toMatchObject({ status: 'ACTIVE' });
  });

  it('only the invited address answers an invitation by id', async () => {
    const { service, users } = setup();
    users.push({ id: 'ion', email: 'ion@seatiko.test', role: 'guest', displayName: 'Ion', firstName: 'Ion', lastName: '', locale: 'ru' });
    const invited = await service.invite('owner', 'venue-1', 'ana@seatiko.test');
    expect(await code(service.declineOwn('ion', invited.id))).toBe('invite_not_found');
    expect(await code(service.accept('ion', invited.id))).toBe('forbidden');
    expect(await service.myInvites('ion')).toEqual([]);
    expect(await service.declineOwn('ana', invited.id)).toMatchObject({ status: 'DECLINED' });
  });
});
