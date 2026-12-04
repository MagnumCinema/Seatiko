import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { Env } from '../../config/env.schema.js';
import { Mailer } from '../../integrations/messaging/mailer.js';
import { presentUser } from '../accounts/accounts.presenter.js';
import { AccountsService } from '../accounts/accounts.service.js';
import { badRequest, conflict, forbidden, notFound, pgCode } from '../../core/errors/domain-error.js';
import { Clock, dbDate, formatDbTime, VENUE_TIME_ZONE, venueLocalParts, venueLocalTime } from '../../core/time/time.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PlatformAuditService } from '../platform-audit/platform-audit.js';
import { SHIFT_REQUEST, type ShiftRequestEvent } from '../staff-live/staff-live.events.js';
import { VenueActivityService } from '../venue-activity/venue-activity.js';
import { VenueAccessService } from '../venue-access/venue-access.service.js';
import type { ActivityChange } from '../../database/schema/index.js';
import { type RoleLabel, VenueRolesService } from '../venue-roles/venue-roles.service.js';
import { inviteMail, mailLocale } from './domain/invite-mail.js';
import { hashInviteToken, INVITE_RESEND_COOLDOWN_SECONDS, INVITE_TTL_DAYS, looksLikeInviteToken, newInviteToken, qrKey, qrToken, readQrToken } from './domain/join-tokens.js';
import {
  actualMinutes,
  clockInDecision,
  isAutoCloseDue,
  isEarlyLeave,
  plannedMinutes,
  shiftBounds,
  type PlannedShift,
} from './domain/clock-rules.js';
import { addDays, dayDiff, SHIFT_RESPONSES, type ShiftProblem, shiftProblems, strictMinutes, validDate } from './domain/shift-rules.js';
import { patternProblem, workDays } from './domain/shift-patterns.js';
import { type ClockEventRow, type MemberRow, type PatternRow, type ShiftRow, StaffTeamRepository, type Tx } from './staff-team.repository.js';

export type PatternStaff = Array<{ staff_id: string; phase?: number }>;
export type PatternInput = {
  kind?: string;
  on_days?: number;
  off_days?: number;
  weekdays?: number[];
  start_date?: string;
  end_date?: string;
  start_time?: string;
  end_time?: string;
  staff?: PatternStaff;
  note?: string;
  allow_short_rest?: boolean;
};
export type PatternPatch = Omit<PatternInput, 'kind' | 'on_days' | 'off_days' | 'weekdays' | 'start_date'> & { from_date?: string };

/** A shift series as the API shows it (BACKEND_TASKS №32). */
const presentPattern = (p: PatternRow) => ({
  id: p.id,
  venue_id: p.venueId,
  kind: p.kind,
  ...(p.kind === 'cycle' ? { on_days: p.onDays, off_days: p.offDays } : { weekdays: p.weekdays }),
  start_date: p.startDate,
  end_date: p.endDate,
  start_time: p.startTime,
  end_time: p.endTime,
  staff: p.members.map((m) => ({ staff_id: m.staffId, phase: m.phase })),
  ...(p.note ? { note: p.note } : {}),
  created_at: formatDbTime(p.createdAt),
  updated_at: formatDbTime(p.updatedAt),
});

/** "2/2 · 09:00–21:00 · 2026-12-01 → 2026-12-31" for the journal. */
const patternLabel = (p: Pick<PatternRow, 'kind' | 'onDays' | 'offDays' | 'weekdays' | 'startTime' | 'endTime' | 'startDate' | 'endDate'>) =>
  `${p.kind === 'cycle' ? `${p.onDays}/${p.offDays}` : p.weekdays.join(',')} · ${p.startTime}–${p.endTime} · ${p.startDate} → ${p.endDate}`;

export type ShiftInput = { staff_id?: string; date?: string; start_time?: string; end_time?: string; note?: string; allow_short_rest?: boolean };
export type ShiftPatch = { date?: string; start_time?: string; end_time?: string; note?: string; allow_short_rest?: boolean };
/** A shift a batch or copy did not create, and why. */
export type SkippedShift = { staff_id: string; date: string; reason: ShiftProblem | 'inactive' | 'unknown_staff' };
export type BatchInput = { staff_ids?: string[]; dates?: string[]; start_time?: string; end_time?: string; note?: string; allow_short_rest?: boolean };

const presentMember = (m: MemberRow, displayName?: string | null) => {
  const name = m.name || (m.userId && displayName) || '';
  return {
    id: m.id,
    venue_id: m.venueId,
    ...(m.userId ? { user_id: m.userId } : {}),
    ...(name ? { name } : {}),
    email: m.email,
    role: m.role,
    status: m.status,
    on_shift: m.onShift,
    ...(m.onShift && m.onShiftSince ? { on_shift_since: formatDbTime(m.onShiftSince) } : {}),
    ...(m.phone ? { phone: m.phone } : {}),
    created_at: formatDbTime(m.createdAt),
    // Invitation by link (BACKEND_TASKS №15).
    ...(m.invitedAt ? { invited_at: formatDbTime(m.invitedAt) } : {}),
    ...(m.status === 'INVITED' && m.inviteExpiresAt ? { invite_expires_at: formatDbTime(m.inviteExpiresAt) } : {}),
    ...(m.acceptedAt ? { accepted_at: formatDbTime(m.acceptedAt) } : {}),
  };
};

type Labels = Map<string, RoleLabel>;

/** Shifts go only to members on the team: not removed (REVOKED), not still asking to join, not having said no. */
const schedulable = (m: MemberRow) => m.status !== 'REVOKED' && m.status !== 'PENDING_APPROVAL' && m.status !== 'DECLINED';

/** The name a person goes by: the display name, else first and last name. */
const personName = (u: { displayName?: string | null; firstName?: string | null; lastName?: string | null } | undefined) =>
  u ? u.displayName || `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() : '';

/** A shift with its role label: role_name is the owner's custom name ('' = translated preset name). */
const presentShift = (s: ShiftRow, labels?: Labels) => {
  const label = labels?.get(`${s.venueId}\u0000${s.role}`);
  return {
  id: s.id,
  venue_id: s.venueId,
  staff_id: s.staffId,
  staff_name: s.staffName,
  role: s.role,
  role_name: label?.name ?? '',
  role_color: label?.color ?? VenueRolesService.fallbackColor(s.role),
  date: s.date,
  start_time: s.startTime,
  end_time: s.endTime,
  status: s.status,
  ...(s.patternId ? { pattern_id: s.patternId } : {}),
  ...(s.note ? { note: s.note } : {}),
  ...(s.reason ? { reason: s.reason } : {}),
  created_at: formatDbTime(s.createdAt),
  updated_at: formatDbTime(s.updatedAt),
  };
};

/** Venue team (clock in/out, schedule) and the work schedule. */

/** A shift as one readable line for the journal: "Ion Popescu · 2026-12-02 09:00–17:00". */
const shiftLabel = (s: { staffName: string; date: string; startTime: string; endTime: string }) => `${s.staffName} · ${s.date} ${s.startTime}–${s.endTime}`;

const dayStartIso = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return venueLocalTime(y, m, d, 0).toISOString();
};

const dayEndIso = (day: string) => new Date(Date.parse(dayStartIso(addDays(day, 1))) - 1).toISOString();

/** One clock session with planned vs actual minutes (payroll math unchanged — only exposed). */
const presentClockEvent = (e: ClockEventRow, shift?: ShiftRow | null) => {
  const planned = shift ? plannedMinutes({ startTime: shift.startTime, endTime: shift.endTime }) : undefined;
  const out = e.clockedOutAt ? dbDate(e.clockedOutAt) : undefined;
  const actual = out ? actualMinutes(dbDate(e.clockedInAt), out) : undefined;
  return {
    id: e.id,
    venue_id: e.venueId,
    staff_id: e.staffId,
    shift_id: e.shiftId,
    clocked_in_at: formatDbTime(e.clockedInAt),
    ...(e.clockedOutAt ? { clocked_out_at: formatDbTime(e.clockedOutAt) } : {}),
    late: e.late,
    early_leave: e.earlyLeave,
    auto_closed: e.autoClosed,
    ...(shift
      ? {
          planned: { date: shift.date, start_time: shift.startTime, end_time: shift.endTime, minutes: planned },
        }
      : {}),
    ...(actual !== undefined ? { actual_minutes: actual } : {}),
    created_at: formatDbTime(e.createdAt),
  };
};

@Injectable()
export class StaffTeamService {
  private readonly logger = new Logger(StaffTeamService.name);
  private readonly siteUrl: string;
  private readonly qrKey: Buffer;

  constructor(
    private readonly repo: StaffTeamRepository,
    private readonly access: VenueAccessService,
    private readonly roles: VenueRolesService,
    private readonly journal: VenueActivityService,
    private readonly notifications: NotificationsService,
    private readonly events: EventEmitter2,
    private readonly mailer: Mailer,
    private readonly accounts: AccountsService,
    private readonly audit: PlatformAuditService,
    private readonly clock: Clock,
    config: ConfigService<Env, true>,
  ) {
    this.siteUrl = config.get('PUBLIC_SITE_URL', { infer: true }).replace(/\/$/, '');
    this.qrKey = qrKey(config.get('JWT_SECRET', { infer: true }));
  }

  /** The instant a shift starts (venue time). */
  private shiftStart(s: ShiftRow): Date {
    const [y, m, d] = s.date.split('-').map(Number);
    return venueLocalTime(y, m, d, strictMinutes(s.startTime) ?? 0);
  }

  /**
   * Tells the people who plan shifts (the owner and members with venue.shifts_manage, not the person
   * themselves) that someone declined a shift, asked for a swap or took that back — in the app, and
   * by push to their browsers (StaffPushListener).
   */
  private async tellPlanners(s: ShiftRow, kind: ShiftRequestEvent['kind'], actorId: string) {
    const planners = (await this.access.usersWith(s.venueId, 'venue.shifts_manage')).filter((id) => id !== actorId);
    const at = this.shiftStart(s);
    await this.notifications.send(kind, planners, { venueId: s.venueId, shiftId: s.id, staffName: s.staffName, at });
    this.events.emit(SHIFT_REQUEST, { venueId: s.venueId, shiftId: s.id, staffName: s.staffName, kind, at, actorId } satisfies ShiftRequestEvent);
  }

  /** A journal entry about a team member or shift (BACKEND_TASKS №33). */
  private log(venueId: string, actorId: string, action: string, target: { type: 'staff' | 'shift'; id: string; label: string }, extra: { changes?: ActivityChange[]; note?: string } = {}) {
    return this.journal.log({ venueId, actorId, action, target, ...extra });
  }

  /** Shifts presented with role names and colours of their venues. */
  private async presentShifts(rows: ShiftRow[]) {
    const labels = await this.roles.labels(rows.map((s) => s.venueId));
    return rows.map((s) => presentShift(s, labels));
  }

  private async presentOne(row: ShiftRow) {
    return (await this.presentShifts([row]))[0];
  }

  private now() {
    return this.clock.now().toISOString();
  }

  /**
   * Invites by email (BACKEND_TASKS №15): everyone gets a link to /staff/join and joins only by
   * accepting it there. A person who already has an account is also told in the app; nobody joins a
   * team just because an owner typed their address. The email is in the person's own language when
   * they have an account, else in `locale` or the inviting person's. Someone who declined before can
   * be invited again.
   */
  async invite(ownerId: string, id: string, email: string, name = '', role = '', locale = '') {
    const standing = await this.access.requireStanding(ownerId, id, 'venue.staff_manage');
    const venueId = standing.venueId;
    const addr = email.trim().toLowerCase();
    if (!addr) throw badRequest('bad_request');
    const roleKey = await this.roles.resolveKey(venueId, role);
    await this.roles.checkGrant(standing, roleKey);
    // One membership per e-mail: a second invite would make one person two in the schedule (№44).
    const existing = await this.repo.memberByEmail(venueId, addr);
    if (existing && existing.status !== 'DECLINED') throw conflict('already_member', { staff_id: existing.id, status: existing.status });
    const now = this.clock.now();
    if (existing) this.coolDown(existing, now);
    const user = await this.repo.userByEmail(addr);
    const link = newInviteToken();
    const invitation = {
      userId: '',
      name: name.trim() || personName(user),
      role: roleKey,
      status: 'INVITED',
      invitedAt: now.toISOString(),
      invitedBy: ownerId,
      inviteTokenHash: link.hash,
      inviteExpiresAt: this.inviteExpiry(now),
      acceptedAt: null,
    };
    const member = await (existing
      ? this.repo.updateMember(existing.id, invitation)
      : this.repo.insertMember({ id: randomUUID(), venueId, email: addr, onShift: false, createdAt: now.toISOString(), ...invitation })
    ).catch((error: unknown) => {
      if (pgCode(error) === '23505') throw conflict('already_member');
      throw error;
    });
    await this.log(venueId, ownerId, 'STAFF_INVITED', { type: 'staff', id: member.id, label: member.name || addr }, { changes: [{ field: 'role', before: existing?.role ?? null, after: roleKey }] });
    await this.sendInvite(member, link.token, ownerId, user, locale);
    return presentMember(member);
  }

  /** The invitation email, and for an existing account the notice in the app as well. */
  private async sendInvite(m: MemberRow, token: string, inviterId: string, user: { id: string; locale?: string | null } | undefined, locale: string) {
    if (user) await this.notifications.send('STAFF_INVITED', [user.id], { venueId: m.venueId, staffName: m.name || m.email });
    await this.mailInvite(m, token, inviterId, user?.locale || locale);
  }

  /** At most one invitation email per member a minute: 409 too_soon with `retry_after` seconds. */
  private coolDown(m: MemberRow, now: Date) {
    const last = m.invitedAt ? new Date(m.invitedAt).getTime() : 0;
    const wait = Math.ceil((last + INVITE_RESEND_COOLDOWN_SECONDS * 1000 - now.getTime()) / 1000);
    if (wait > 0) throw conflict('too_soon', { retry_after: wait });
  }

  private inviteExpiry(from: Date): string {
    return new Date(from.getTime() + INVITE_TTL_DAYS * 86_400_000).toISOString();
  }

  /** The page that accepts an invitation: /staff/join?invite=<token>. */
  private joinLink(param: 'invite' | 'qr', token: string): string {
    return `${this.siteUrl}/staff/join?${param}=${encodeURIComponent(token)}`;
  }

  /** The invitation email; a delivery failure is in the outbox, the invitation stands. */
  private async mailInvite(m: MemberRow, token: string, inviterId: string, locale = '') {
    const [venue, inviter] = await Promise.all([this.repo.venueName(m.venueId), this.repo.user(inviterId)]);
    const lang = mailLocale(locale || inviter?.locale);
    const mail = inviteMail(lang, {
      venue: venue?.[lang] || venue?.ru || 'Seatiko',
      inviter: inviter?.displayName || '',
      link: this.joinLink('invite', token),
      expiresAt: m.inviteExpiresAt ? new Date(m.inviteExpiresAt) : new Date(this.inviteExpiry(this.clock.now())),
      timeZone: VENUE_TIME_ZONE,
    });
    const receipt = await this.mailer.send({ to: m.email, ...mail, kind: 'staff_invite', sensitive: true });
    if (receipt.status === 'FAILED') this.logger.warn(`staff invite ${m.id}: email not delivered`);
  }

  /**
   * «Отправить ещё раз»: a new link (the old one stops working) valid INVITE_TTL_DAYS from now. It
   * also invites again someone who declined.
   */
  async resendInvite(ownerId: string, id: string, staffId: string, locale = '') {
    const standing = await this.access.requireStanding(ownerId, id, 'venue.staff_manage');
    const m = await this.teamMember(standing.venueId, staffId);
    await this.roles.checkGrant(standing, m.role);
    if (m.status !== 'INVITED' && m.status !== 'DECLINED') throw conflict('invalid_status', { status: m.status });
    const now = this.clock.now();
    this.coolDown(m, now);
    const link = newInviteToken();
    const updated = await this.repo.updateMember(staffId, { status: 'INVITED', inviteTokenHash: link.hash, invitedAt: now.toISOString(), inviteExpiresAt: this.inviteExpiry(now), invitedBy: ownerId });
    if (m.status === 'DECLINED') await this.log(m.venueId, ownerId, 'STAFF_INVITED', { type: 'staff', id: m.id, label: m.name || m.email }, { changes: [{ field: 'status', before: 'DECLINED', after: 'INVITED' }] });
    await this.sendInvite(updated, link.token, ownerId, await this.repo.userByEmail(m.email), locale);
    return presentMember(updated);
  }

  /**
   * The open invitation behind a link: 404 invite_not_found (unknown, or replaced by a newer link),
   * 409 invite_declined, 409 invite_used (accepted, or the person left the team since), 409
   * invite_expired.
   */
  private async openInvite(token: string): Promise<MemberRow> {
    const m = looksLikeInviteToken(token) ? await this.repo.memberByInviteHash(hashInviteToken(token)) : undefined;
    if (!m) throw notFound('invite_not_found');
    return this.stillOpen(m);
  }

  private stillOpen(m: MemberRow): MemberRow {
    if (m.status === 'DECLINED') throw conflict('invite_declined');
    if (m.status !== 'INVITED') throw conflict('invite_used');
    if (m.inviteExpiresAt && new Date(m.inviteExpiresAt).getTime() <= this.clock.now().getTime()) throw conflict('invite_expired');
    return m;
  }

  /** An invitation as the join page shows it: the venue, the role, who invited and the address it went to. */
  private async presentInvite(m: MemberRow) {
    const [venue, labels, account, inviter] = await Promise.all([
      this.repo.venueName(m.venueId),
      this.roles.labels([m.venueId]),
      this.repo.userByEmail(m.email),
      m.invitedBy ? this.repo.user(m.invitedBy) : undefined,
    ]);
    const label = labels.get(`${m.venueId}\u0000${m.role}`);
    return {
      id: m.id,
      venue_id: m.venueId,
      venue_name: venue ?? { ru: '', en: '', ro: '' },
      role: m.role,
      role_name: label?.name ?? '',
      role_color: label?.color ?? VenueRolesService.fallbackColor(m.role),
      ...(m.name ? { name: m.name } : {}),
      email: m.email,
      invited_by_name: personName(inviter),
      ...(m.invitedAt ? { invited_at: formatDbTime(m.invitedAt) } : {}),
      ...(m.inviteExpiresAt ? { expires_at: formatDbTime(m.inviteExpiresAt) } : {}),
      // An account with this address exists: the page asks to sign in instead of signing up.
      account_exists: !!account,
    };
  }

  /** What the join page shows before the person answers. */
  async invitePreview(token: string) {
    return this.presentInvite(await this.openInvite(token));
  }

  /** The open invitations to the signed-in person's address (the page without a link, the app notice). */
  async myInvites(userId: string) {
    const user = await this.repo.user(userId);
    if (!user) throw notFound('not_found');
    const now = this.clock.now().getTime();
    const open = (await this.repo.membershipsOf(user)).filter(
      (m) => m.status === 'INVITED' && m.email.toLowerCase() === user.email.toLowerCase() && (!m.inviteExpiresAt || new Date(m.inviteExpiresAt).getTime() > now),
    );
    return Promise.all(open.map((m) => this.presentInvite(m)));
  }

  /** Links a membership to the account, makes the person staff and journals the join. */
  private async join(m: MemberRow, userId: string, actorId = userId) {
    // The token hash stays: the link then answers invite_used (sign in) instead of not found.
    const updated = await this.repo.updateMember(m.id, { userId, status: 'ACTIVE', acceptedAt: this.now() });
    await this.repo.makeStaff(userId, this.now());
    await this.log(m.venueId, actorId, 'STAFF_JOINED', { type: 'staff', id: m.id, label: m.name || m.email }, { changes: [{ field: 'status', before: m.status, after: 'ACTIVE' }] });
    return updated;
  }

  /**
   * The person said yes or no to an invitation: the team managers (the owner among them) are told in
   * the app and the platform journal keeps who answered.
   */
  private async answered(m: MemberRow, kind: 'STAFF_INVITE_ACCEPTED' | 'STAFF_INVITE_DECLINED', actorId: string | null) {
    const managers = (await this.access.usersWith(m.venueId, 'venue.staff_manage')).filter((id) => id !== actorId);
    await this.notifications.send(kind, managers, { venueId: m.venueId, staffName: m.name || m.email });
    await this.audit.record({
      actorId,
      action: kind === 'STAFF_INVITE_ACCEPTED' ? 'staff.invite_accepted' : 'staff.invite_declined',
      target: { type: 'staff_member', id: m.id },
      before: { status: m.status },
      after: { status: kind === 'STAFF_INVITE_ACCEPTED' ? 'ACTIVE' : 'DECLINED', venue_id: m.venueId, role: m.role, invited_by: m.invitedBy || null },
    });
  }

  /** «Принять» with the account: it must hold the invited address (403 email_mismatch). */
  private async acceptAs(userId: string, m: MemberRow) {
    const user = await this.repo.user(userId);
    if (!user) throw notFound('not_found');
    if (user.email.toLowerCase() !== m.email.toLowerCase()) throw forbidden('email_mismatch');
    const joined = await this.join(m, userId);
    // The link came to this address: it is the person's.
    await this.repo.confirmEmail(userId, this.now());
    await this.answered(m, 'STAFF_INVITE_ACCEPTED', userId);
    return presentMember(joined);
  }

  /** The signed-in person accepts the invitation of the link sent to their address. */
  async acceptInvite(userId: string, token: string) {
    return this.acceptAs(userId, await this.openInvite(token));
  }

  /**
   * «Отклонить»: no sign-in needed, the link is enough. The answer is the address owner's (the link
   * went there). The managers are told; the link then says invite_declined.
   */
  async declineInvite(token: string) {
    const m = await this.openInvite(token);
    const account = await this.repo.userByEmail(m.email);
    return this.declineAs(m, account?.id ?? null);
  }

  private async declineAs(m: MemberRow, actorId: string | null) {
    const updated = await this.repo.updateMember(m.id, { status: 'DECLINED' });
    await this.log(m.venueId, actorId ?? '', 'STAFF_INVITE_DECLINED', { type: 'staff', id: m.id, label: m.name || m.email }, { changes: [{ field: 'status', before: m.status, after: 'DECLINED' }] });
    await this.answered(m, 'STAFF_INVITE_DECLINED', actorId);
    return presentMember(updated);
  }

  /** An open invitation to the signed-in person's own address, by its id (from GET /staff/invites). */
  private async ownInvite(userId: string, inviteId: string) {
    const user = await this.repo.user(userId);
    const m = await this.repo.member(inviteId);
    if (!user || !m || m.email.toLowerCase() !== user.email.toLowerCase()) throw notFound('invite_not_found');
    return this.stillOpen(m);
  }

  /** «Отклонить» in the list of one's invitations. */
  async declineOwn(userId: string, inviteId: string) {
    return this.declineAs(await this.ownInvite(userId, inviteId), userId);
  }

  /**
   * Signs up from the invitation link with the invited address and joins the team: answers like
   * /auth/register plus the membership. 409 account_exists — sign in and accept instead.
   */
  async registerByInvite(input: { token: string; first_name: string; last_name?: string; password: string; locale?: string }) {
    const m = await this.openInvite(input.token);
    if (await this.repo.userByEmail(m.email)) throw conflict('account_exists');
    const session = await this.accounts
      .register({ email: m.email, password: input.password, first_name: input.first_name, last_name: input.last_name ?? '', ...(input.locale ? { locale: input.locale } : {}) })
      .catch((error: unknown) => {
        if ((error as { code?: string }).code === 'email_taken') throw conflict('account_exists');
        throw error;
      });
    const staff = await this.join(m, session.user.id);
    // The link came to this address: no separate confirmation email is needed.
    await this.repo.confirmEmail(session.user.id, this.now());
    await this.answered(m, 'STAFF_INVITE_ACCEPTED', session.user.id);
    return { ...session, user: presentUser(await this.accounts.user(session.user.id)), staff: presentMember(staff) };
  }

  /** The shift QR for the cabinet screen: it changes every 10 minutes, a code works for 10–20. */
  async qrInvite(ownerId: string, id: string) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.staff_manage');
    const qr = qrToken(this.qrKey, venueId, this.clock.now());
    return { venue_id: venueId, token: qr.token, url: this.joinLink('qr', qr.token), refresh_at: qr.refreshAt.toISOString(), expires_at: qr.expiresAt.toISOString() };
  }

  /**
   * Someone at the shift scanned the QR: a request the owner approves in one click
   * (PENDING_APPROVAL, no access until then). An open invitation for this address is accepted at
   * once; a second scan returns the same request. 400 invalid_qr, 409 qr_expired, 409 already_member,
   * 409 staff_inactive (removed from the team: the owner can bring them back).
   */
  async requestJoin(userId: string, qr: string, name = '') {
    const read = readQrToken(this.qrKey, qr.trim(), this.clock.now());
    if (!read) throw badRequest('invalid_qr');
    if (read === 'expired') throw conflict('qr_expired');
    const { venueId } = read;
    const user = await this.repo.user(userId);
    if (!user) throw notFound('not_found');
    const existing = await this.repo.memberOf(venueId, user);
    if (existing?.status === 'ACTIVE') throw conflict('already_member', { staff_id: existing.id });
    if (existing?.status === 'REVOKED') throw conflict('staff_inactive');
    if (existing?.status === 'PENDING_APPROVAL') return presentMember(existing);
    // Scanning the QR at the shift is the person's own yes to an open invitation.
    if (existing?.status === 'INVITED') {
      const joined = await this.join(existing, userId);
      await this.answered(existing, 'STAFF_INVITE_ACCEPTED', userId);
      return presentMember(joined);
    }
    const who = name.trim() || personName(user);
    const request = { userId, name: who, status: 'PENDING_APPROVAL', inviteTokenHash: '', inviteExpiresAt: null };
    // Someone who declined an invitation and now asks to join: the same row becomes the request.
    const member = await (existing
      ? this.repo.updateMember(existing.id, request)
      : this.repo.insertMember({ id: randomUUID(), venueId, email: user.email.toLowerCase(), role: await this.roles.resolveKey(venueId, ''), onShift: false, createdAt: this.now(), ...request })
    ).catch((error: unknown) => {
      if (pgCode(error) === '23505') throw conflict('already_member');
      throw error;
    });
    const managers = (await this.access.usersWith(venueId, 'venue.staff_manage')).filter((id) => id !== userId);
    await this.notifications.send('STAFF_JOIN_REQUESTED', managers, { venueId, staffName: who || user.email });
    return presentMember(member);
  }

  /** «Принять»: the person who scanned the QR joins in `role` (else the role suggested). */
  async approve(ownerId: string, id: string, staffId: string, role = '') {
    const standing = await this.access.requireStanding(ownerId, id, 'venue.staff_manage');
    const m = await this.teamMember(standing.venueId, staffId);
    if (m.status !== 'PENDING_APPROVAL') throw conflict('invalid_status', { status: m.status });
    const roleKey = role ? await this.roles.resolveKey(standing.venueId, role) : m.role;
    await this.roles.checkGrant(standing, roleKey);
    if (roleKey !== m.role) await this.repo.updateMember(staffId, { role: roleKey });
    const joined = await this.join({ ...m, role: roleKey }, m.userId, ownerId);
    await this.notifications.send('STAFF_JOIN_APPROVED', [m.userId], { venueId: standing.venueId });
    return presentMember(joined);
  }

  /** «Отклонить»: the request is dropped; the person may scan again. */
  async declineJoin(ownerId: string, id: string, staffId: string) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.staff_manage');
    const m = await this.teamMember(venueId, staffId);
    if (m.status !== 'PENDING_APPROVAL') throw conflict('invalid_status', { status: m.status });
    await this.repo.deleteMember(staffId);
    return { ok: true };
  }

  async team(ownerId: string, id: string) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.staff_manage', 'venue.shifts_manage');
    await this.autoCloseForgotten({ venueId });
    const order = new Map((await this.roles.ensure(venueId)).map((r) => [r.key, r.position]));
    const pos = (key: string) => order.get(key) ?? Number.MAX_SAFE_INTEGER;
    return (await this.repo.team(venueId))
      .map(({ m, displayName }) => presentMember(m, displayName))
      .sort((a, b) => pos(a.role) - pos(b.role) || a.role.localeCompare(b.role) || (a.name ?? '').localeCompare(b.name ?? '') || a.id.localeCompare(b.id));
  }

  private async teamMember(venueId: string, staffId: string): Promise<MemberRow> {
    const m = await this.repo.member(staffId);
    if (!m || m.venueId !== venueId) throw notFound('not_found');
    return m;
  }

  private venueToday(): string {
    const p = venueLocalParts(this.clock.now());
    return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
  }

  /** Removes a member with their shifts from today on (unless kept), in one transaction (№44). */
  async remove(ownerId: string, id: string, staffId: string, futureShifts: 'delete' | 'keep' = 'delete') {
    const standing = await this.access.requireStanding(ownerId, id, 'venue.staff_manage');
    const venueId = standing.venueId;
    const m = await this.teamMember(venueId, staffId);
    await this.roles.checkGrant(standing, m.role);
    const { deletedShifts } = await this.repo.retire(staffId, 'delete', this.venueToday(), futureShifts === 'delete', this.now());
    await this.log(venueId, ownerId, 'STAFF_REMOVED', { type: 'staff', id: staffId, label: m.name || m.email }, deletedShifts ? { note: String(deletedShifts) } : {});
    return { ok: true, deleted_shifts: deletedShifts };
  }

  /** No access to /staff and no new shifts; history and past shifts stay (№44). */
  async deactivate(ownerId: string, id: string, staffId: string, futureShifts: 'delete' | 'keep' = 'delete') {
    const standing = await this.access.requireStanding(ownerId, id, 'venue.staff_manage');
    const venueId = standing.venueId;
    const m = await this.teamMember(venueId, staffId);
    await this.roles.checkGrant(standing, m.role);
    if (m.status === 'REVOKED') throw conflict('already_inactive');
    const { member, deletedShifts } = await this.repo.retire(staffId, 'deactivate', this.venueToday(), futureShifts === 'delete', this.now());
    await this.log(venueId, ownerId, 'STAFF_DEACTIVATED', { type: 'staff', id: staffId, label: m.name || m.email }, { changes: [{ field: 'status', before: m.status, after: 'REVOKED' }], ...(deletedShifts ? { note: String(deletedShifts) } : {}) });
    return { staff: presentMember(member!), deleted_shifts: deletedShifts };
  }

  async reactivate(ownerId: string, id: string, staffId: string) {
    const standing = await this.access.requireStanding(ownerId, id, 'venue.staff_manage');
    const venueId = standing.venueId;
    const m = await this.teamMember(venueId, staffId);
    await this.roles.checkGrant(standing, m.role);
    if (m.status !== 'REVOKED') throw conflict('not_inactive');
    const status = m.userId ? 'ACTIVE' : 'INVITED';
    const updated = await this.repo.updateMember(staffId, { status });
    await this.log(venueId, ownerId, 'STAFF_REACTIVATED', { type: 'staff', id: staffId, label: m.name || m.email }, { changes: [{ field: 'status', before: 'REVOKED', after: status }] });
    return presentMember(updated);
  }

  /** Name and work phone of a member (the role has its own checks in assignRole). */
  async updateDetails(ownerId: string, id: string, staffId: string, patch: { name?: string; phone?: string }) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.staff_manage');
    const m = await this.teamMember(venueId, staffId);
    const next = { name: patch.name?.trim() ?? m.name, phone: patch.phone?.trim() ?? m.phone };
    const changes = (['name', 'phone'] as const).filter((k) => next[k] !== m[k]).map((k) => ({ field: k, before: m[k] || null, after: next[k] || null }));
    if (!changes.length) return presentMember(m);
    const updated = await this.repo.updateMember(staffId, next);
    await this.log(venueId, ownerId, 'STAFF_UPDATED', { type: 'staff', id: staffId, label: next.name || m.email }, { changes });
    return presentMember(updated);
  }

  /** Gives a team member another venue role; their upcoming shifts follow. */
  async assignRole(ownerId: string, id: string, staffId: string, role: string) {
    const standing = await this.access.requireStanding(ownerId, id, 'venue.staff_manage');
    const venueId = standing.venueId;
    const m = await this.teamMember(venueId, staffId);
    if (!role.trim()) throw badRequest('unknown_role');
    const key = await this.roles.resolveKey(venueId, role);
    await this.roles.checkGrant(standing, m.role);
    await this.roles.checkGrant(standing, key);
    const updated = await this.repo.updateMember(staffId, { role: key });
    await this.repo.setUpcomingShiftsRole(staffId, key, this.venueToday());
    if (m.role !== key) await this.log(venueId, ownerId, 'STAFF_ROLE_CHANGED', { type: 'staff', id: staffId, label: m.name || m.email }, { changes: [{ field: 'role', before: m.role, after: key }] });
    return presentMember(updated);
  }

  /** Who is on shift now at the venue (from clock events, not a manual flag). */
  async onShiftNow(ownerId: string, id: string) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.staff_manage', 'venue.shifts_manage');
    await this.autoCloseForgotten({ venueId });
    return (await this.repo.onShiftMembers(venueId)).map(({ m, displayName }) => presentMember(m, displayName));
  }

  /** Clock history of one member; from/to are venue-local YYYY-MM-DD (inclusive). */
  async clockHistory(ownerId: string, id: string, staffId: string, fromDay?: string, toDay?: string) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.staff_manage', 'venue.shifts_manage', 'venue.analytics');
    await this.teamMember(venueId, staffId);
    if (fromDay && !validDate(fromDay)) throw badRequest('invalid_date');
    if (toDay && !validDate(toDay)) throw badRequest('invalid_date');
    const fromIso = fromDay ? dayStartIso(fromDay) : undefined;
    const toIso = toDay ? dayEndIso(toDay) : undefined;
    const events = await this.repo.clockHistory(venueId, staffId, fromIso, toIso);
    const shifts = new Map((await Promise.all(events.map((e) => this.repo.shift(e.shiftId)))).filter(Boolean).map((s) => [s!.id, s!]));
    return events.map((e) => presentClockEvent(e, shifts.get(e.shiftId)));
  }

  /**
   * Staff clock-in at a venue against the planned schedule (BACKEND_TASKS №44).
   * Only ACTIVE members; REVOKED and others are refused. One open session at a time.
   */
  async clockIn(userId: string, venueOrAppId: string) {
    const venueId = await this.access.resolveVenueId(venueOrAppId);
    const member = await this.requireActiveClockMember(userId, venueId);
    await this.autoCloseForgotten({ staffId: member.id });
    if (await this.repo.openClock(member.id)) throw conflict('already_clocked_in');
    const today = this.venueToday();
    const days = [addDays(today, -1), today, addDays(today, 1)];
    const rows = await this.repo.clockableShifts(member.id, days);
    const planned: PlannedShift[] = rows.map((s) => ({ id: s.id, date: s.date, startTime: s.startTime, endTime: s.endTime }));
    const decision = clockInDecision(planned, this.clock.now());
    if (!decision.ok) throw conflict(decision.reason);
    const at = this.now();
    const event = await this.repo.openClockSession(
      {
        id: randomUUID(),
        venueId,
        staffId: member.id,
        shiftId: decision.shift.id,
        clockedInAt: at,
        late: decision.late,
        earlyLeave: false,
        autoClosed: false,
        createdAt: at,
      },
      member.id,
      at,
    ).catch((error: unknown) => {
      if (pgCode(error) === '23505') throw conflict('already_clocked_in');
      throw error;
    });
    const shift = rows.find((s) => s.id === decision.shift.id);
    return { clock: presentClockEvent(event, shift), staff: presentMember(await this.repo.member(member.id) as MemberRow) };
  }

  /** Staff clock-out of the open session at a venue. */
  async clockOut(userId: string, venueOrAppId: string) {
    const venueId = await this.access.resolveVenueId(venueOrAppId);
    const member = await this.requireActiveClockMember(userId, venueId);
    await this.autoCloseForgotten({ staffId: member.id });
    const open = await this.repo.openClock(member.id);
    if (!open || open.venueId !== venueId) throw conflict('not_clocked_in');
    const shift = await this.repo.shift(open.shiftId);
    const now = this.clock.now();
    const early = shift ? isEarlyLeave({ id: shift.id, date: shift.date, startTime: shift.startTime, endTime: shift.endTime }, now) : false;
    const event = await this.repo.closeClockSession(open.id, member.id, {
      clockedOutAt: now.toISOString(),
      earlyLeave: early,
      autoClosed: false,
    });
    return { clock: presentClockEvent(event, shift), staff: presentMember(await this.repo.member(member.id) as MemberRow) };
  }

  /** Own clock status at a venue (open session + whether clock-in is available). */
  async myClock(userId: string, venueOrAppId: string) {
    const venueId = await this.access.resolveVenueId(venueOrAppId);
    const member = await this.requireActiveClockMember(userId, venueId);
    await this.autoCloseForgotten({ venueId });
    const open = await this.repo.openClock(member.id);
    if (open) {
      const shift = await this.repo.shift(open.shiftId);
      return { on_shift: true, on_shift_since: formatDbTime(open.clockedInAt), clock: presentClockEvent(open, shift) };
    }
    const today = this.venueToday();
    const days = [addDays(today, -1), today, addDays(today, 1)];
    const rows = await this.repo.clockableShifts(member.id, days);
    const decision = clockInDecision(
      rows.map((s) => ({ id: s.id, date: s.date, startTime: s.startTime, endTime: s.endTime })),
      this.clock.now(),
    );
    return {
      on_shift: false,
      can_clock_in: decision.ok,
      ...(decision.ok
        ? { next_shift: { id: decision.shift.id, date: decision.shift.date, start_time: decision.shift.startTime, end_time: decision.shift.endTime, late: decision.late } }
        : { reason: decision.reason }),
    };
  }

  /**
   * Forgotten clock-outs close once planned end + grace has passed (flagged auto_closed).
   * Recorded end is the planned shift end (not end + grace). Used by the Docker interval job
   * and lazily on Vercel (scoped to a staff member or venue) before clock / team reads.
   */
  async autoCloseForgotten(scope?: { staffId?: string; venueId?: string }): Promise<number> {
    const now = this.clock.now();
    let closed = 0;
    for (const { event, shift } of await this.repo.openClocksWithShift(scope)) {
      const planned = { id: shift.id, date: shift.date, startTime: shift.startTime, endTime: shift.endTime };
      if (!isAutoCloseDue(planned, now)) continue;
      const bounds = shiftBounds(shift.date, shift.startTime, shift.endTime);
      const at = bounds?.end ?? now;
      await this.repo.closeClockSession(event.id, event.staffId, {
        clockedOutAt: at.toISOString(),
        earlyLeave: false,
        autoClosed: true,
      });
      closed += 1;
    }
    return closed;
  }

  private async requireActiveClockMember(userId: string, venueId: string): Promise<MemberRow> {
    const member = await this.repo.memberOfUser(venueId, userId);
    if (!member) throw forbidden();
    if (member.status === 'REVOKED') throw conflict('staff_revoked');
    if (member.status !== 'ACTIVE') throw conflict('staff_inactive');
    return member;
  }

  /**
   * «Принять» in the list of one's invitations (by id, for an account that has the invited address).
   * For a membership already active under the address it links the account.
   */
  async accept(userId: string, inviteId: string) {
    const user = await this.repo.user(userId);
    const m = await this.repo.member(inviteId);
    if (!user || !m) throw notFound('not_found');
    if (m.email && m.email.toLowerCase() !== user.email.toLowerCase()) throw forbidden();
    if (m.status !== 'ACTIVE') return this.acceptAs(userId, this.stillOpen(m));
    const updated = await this.repo.updateMember(inviteId, { userId });
    await this.repo.makeStaff(userId, this.now());
    return presentMember(updated);
  }

  /**
   * Checks a shift of `m` against everything that person holds (all their venues, the day before and
   * after) and writes it in the same transaction, under a lock on the person (BACKEND_TASKS №30).
   * Short rest blocks unless allowed; then it comes back as a warning.
   */
  private async place(m: MemberRow, c: { date: string; start: string; end: string }, opts: { exceptId?: string; allowShortRest?: boolean }, write: (tx: Tx) => Promise<ShiftRow>) {
    const p = venueLocalParts(this.clock.now());
    const nowDay = this.venueToday();
    return this.repo.personLocked(m.userId || m.email.toLowerCase(), async (tx) => {
      const ids = await this.repo.personMemberIds(m, tx);
      const others = validDate(c.date) ? await this.repo.shiftsAround(ids, addDays(c.date, -1), addDays(c.date, 1), opts.exceptId, undefined, tx) : [];
      const problems = shiftProblems({ date: c.date, startTime: c.start, endTime: c.end }, others, nowDay, p.hour * 60 + p.minute);
      const blocking = problems.filter((x) => x !== 'short_rest' || !opts.allowShortRest);
      if (blocking.length) return { problem: blocking[0], warnings: [] as ShiftProblem[] };
      return { shift: await write(tx), warnings: problems };
    });
  }

  /** The single-shift error for a problem. */
  private refuse(problem: ShiftProblem): never {
    if (problem === 'invalid_time' || problem === 'zero_length') throw badRequest(problem);
    if (problem === 'ended') throw conflict('shift_ended');
    if (problem === 'short_rest') throw conflict('short_rest');
    throw conflict('conflict', { reason: 'overlap' });
  }

  private shiftRow(venueId: string, m: MemberRow, date: string, start: string, end: string, note: string, patternId: string | null = null) {
    const now = this.now();
    return {
      patternId,
      id: randomUUID(),
      venueId,
      staffId: m.id,
      staffName: m.name || m.email,
      role: m.role || 'waiter',
      date,
      startTime: start,
      endTime: end,
      status: 'PENDING',
      note: note.trim(),
      createdAt: now,
      updatedAt: now,
    };
  }

  async createShift(ownerId: string, id: string, input: ShiftInput) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.shifts_manage');
    const m = await this.repo.member((input.staff_id ?? '').trim());
    if (!m || m.venueId !== venueId) throw badRequest('bad_request');
    if (!schedulable(m)) throw conflict('staff_inactive');
    const date = (input.date ?? '').trim();
    const start = (input.start_time ?? '').trim();
    const end = (input.end_time ?? '').trim();
    const placed = await this.place(m, { date, start, end }, { allowShortRest: input.allow_short_rest }, (tx) => this.repo.insertShift(this.shiftRow(venueId, m, date, start, end, input.note ?? ''), tx));
    if (!placed.shift) this.refuse(placed.problem);
    await this.log(venueId, ownerId, 'SHIFT_CREATED', { type: 'shift', id: placed.shift.id, label: shiftLabel(placed.shift) });
    return { shift: await this.presentOne(placed.shift), warnings: placed.warnings };
  }

  /** New date, times or note of a shift, checked without itself; it waits for confirmation again (№30). */
  async updateShift(ownerId: string, id: string, shiftId: string, patch: ShiftPatch) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.shifts_manage');
    const s = await this.repo.shift(shiftId);
    if (!s || s.venueId !== venueId) throw notFound('not_found');
    const m = await this.repo.member(s.staffId);
    if (!m) throw conflict('staff_inactive');
    const next = { date: patch.date?.trim() ?? s.date, start: patch.start_time?.trim() ?? s.startTime, end: patch.end_time?.trim() ?? s.endTime, note: patch.note?.trim() ?? s.note };
    const timeChanged = next.date !== s.date || next.start !== s.startTime || next.end !== s.endTime;
    const placed = await this.place(m, next, { exceptId: s.id, allowShortRest: patch.allow_short_rest }, (tx) =>
      this.repo.updateShift(shiftId, { date: next.date, startTime: next.start, endTime: next.end, note: next.note, ...(timeChanged ? { status: 'PENDING', reason: '' } : {}), updatedAt: this.now() }, tx),
    );
    if (!placed.shift) this.refuse(placed.problem);
    const changes = [
      ['date', s.date, next.date],
      ['start_time', s.startTime, next.start],
      ['end_time', s.endTime, next.end],
      ['note', s.note, next.note],
    ]
      .filter(([, a, b]) => a !== b)
      .map(([field, before, after]) => ({ field, before, after }));
    if (changes.length) await this.log(venueId, ownerId, 'SHIFT_UPDATED', { type: 'shift', id: shiftId, label: shiftLabel(placed.shift) }, { changes });
    return { shift: await this.presentOne(placed.shift), warnings: placed.warnings };
  }

  /** Same hours for several people and days; overlapping ones are skipped (409 when all are). */
  async batch(ownerId: string, id: string, input: BatchInput) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.shifts_manage');
    const start = (input.start_time ?? '').trim();
    const end = (input.end_time ?? '').trim();
    if (!input.staff_ids?.length || !input.dates?.length) throw badRequest('bad_request');
    const created: ShiftRow[] = [];
    const skipped: SkippedShift[] = [];
    for (const staffId of input.staff_ids) {
      const m = await this.repo.member(staffId.trim());
      if (!m || m.venueId !== venueId) {
        for (const date of input.dates) skipped.push({ staff_id: staffId, date: date.trim(), reason: 'unknown_staff' });
        continue;
      }
      for (const raw of input.dates) {
        const date = raw.trim();
        if (!schedulable(m)) {
          skipped.push({ staff_id: m.id, date, reason: 'inactive' });
          continue;
        }
        const placed = await this.place(m, { date, start, end }, { allowShortRest: input.allow_short_rest }, (tx) => this.repo.insertShift(this.shiftRow(venueId, m, date, start, end, input.note ?? ''), tx));
        if (placed.shift) created.push(placed.shift);
        else skipped.push({ staff_id: m.id, date, reason: placed.problem });
      }
    }
    // Bad times are the request's fault, not a skip.
    if (!created.length && skipped.some((x) => x.reason === 'invalid_time' || x.reason === 'zero_length')) throw badRequest(skipped[0].reason);
    if (!created.length && skipped.length) throw conflict('conflict', { skipped });
    if (created.length) await this.log(venueId, ownerId, 'SHIFTS_CREATED', { type: 'shift', id: '', label: `${created.length} · ${start}–${end}` }, { note: skipped.length ? `skipped ${skipped.length}` : '' });
    return { shifts: await this.presentShifts(created), skipped };
  }

  /** Copies the 7 days from the source date to the week from the target date (declined shifts left out). */
  async copyWeek(ownerId: string, id: string, source: string, target: string) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.shifts_manage');
    if (!validDate(source) || !validDate(target)) throw badRequest('bad_request');
    const created: ShiftRow[] = [];
    const skipped: SkippedShift[] = [];
    for (const s of await this.repo.shiftsOf(venueId)) {
      const diff = dayDiff(source, s.date);
      if (s.status === 'DECLINED' || !validDate(s.date) || diff < 0 || diff > 6) continue;
      const date = addDays(target, diff);
      const m = await this.repo.member(s.staffId);
      // Removed people are not copied; deactivated ones and days already over are reported.
      if (!m || m.venueId !== venueId) continue;
      if (!schedulable(m)) {
        skipped.push({ staff_id: m.id, date, reason: 'inactive' });
        continue;
      }
      const placed = await this.place(m, { date, start: s.startTime, end: s.endTime }, { allowShortRest: true }, (tx) =>
        this.repo.insertShift({ ...this.shiftRow(venueId, m, date, s.startTime, s.endTime, s.note), role: m.role || s.role }, tx),
      );
      if (placed.shift) created.push(placed.shift);
      else skipped.push({ staff_id: m.id, date, reason: placed.problem });
    }
    if (!created.length && skipped.length) throw conflict('conflict', { skipped });
    if (created.length) await this.log(venueId, ownerId, 'SHIFTS_COPIED', { type: 'shift', id: '', label: `${source} → ${target} · ${created.length}` }, { note: skipped.length ? `skipped ${skipped.length}` : '' });
    return { shifts: await this.presentShifts(created), created_count: created.length, skipped_count: skipped.length, skipped };
  }

  /** The owner, admins and the venue's own team see its schedule; ?role=<role key> filters. */
  async shifts(userId: string, id: string, role?: string) {
    const standing = await this.access.standing(userId, id);
    if (!standing) throw forbidden();
    const venueId = standing.venueId;
    const filter = role && role !== 'all' ? role.trim() : undefined;
    return this.presentShifts(await this.repo.shiftsOf(venueId, filter));
  }

  // —— Shift series (BACKEND_TASKS №32) ——

  /** The venue's series, for whoever sees its schedule. */
  async patterns(userId: string, id: string) {
    const standing = await this.access.standing(userId, id);
    if (!standing) throw forbidden();
    return (await this.repo.patternsOf(standing.venueId)).map(presentPattern);
  }

  /** Members of the venue a series is for; 400 unknown_staff for a stranger, 409 staff_inactive for a deactivated one. */
  private async patternMembers(venueId: string, staff: PatternStaff): Promise<MemberRow[]> {
    const out: MemberRow[] = [];
    for (const s of staff) {
      const m = await this.repo.member(s.staff_id.trim());
      if (!m || m.venueId !== venueId) throw badRequest('unknown_staff');
      if (m.status === 'REVOKED') throw conflict('staff_inactive');
      out.push(m);
    }
    return out;
  }

  /**
   * Makes the series' shifts from `from` on: each one checked like a single shift (overlaps, rest, days
   * already over); `keep` lists person|date pairs that already have their shift.
   */
  private async fillPattern(venueId: string, p: PatternRow, members: MemberRow[], from: string, allowShortRest: boolean, keep = new Set<string>()) {
    const created: ShiftRow[] = [];
    const skipped: SkippedShift[] = [];
    for (const m of members) {
      const phase = p.members.find((x) => x.staffId === m.id)?.phase ?? 0;
      for (const date of workDays(p, phase, from)) {
        if (keep.has(`${m.id}|${date}`)) continue;
        const placed = await this.place(m, { date, start: p.startTime, end: p.endTime }, { allowShortRest }, (tx) =>
          this.repo.insertShift(this.shiftRow(venueId, m, date, p.startTime, p.endTime, p.note, p.id), tx),
        );
        if (placed.shift) created.push(placed.shift);
        else skipped.push({ staff_id: m.id, date, reason: placed.problem });
      }
    }
    return { created, skipped };
  }

  /**
   * A series: "2/2", "3/3" or any on/off cycle from its first day, or chosen weekdays, for some people
   * with the same hours, until `end_date` (at most 92 days). Its shifts are ordinary shifts with
   * `pattern_id`; a day that does not fit (overlap, short rest, over already) is skipped and reported.
   */
  async createPattern(ownerId: string, id: string, input: PatternInput) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.shifts_manage');
    const staff = input.staff ?? [];
    const shape = {
      kind: (input.kind ?? '') as 'cycle' | 'weekdays',
      onDays: input.on_days ?? 0,
      offDays: input.off_days ?? 0,
      weekdays: [...new Set(input.weekdays ?? [])].sort((a, b) => a - b),
      startDate: (input.start_date ?? '').trim(),
      endDate: (input.end_date ?? '').trim(),
      startTime: (input.start_time ?? '').trim(),
      endTime: (input.end_time ?? '').trim(),
      members: staff.map((s) => ({ staffId: s.staff_id.trim(), phase: s.phase ?? 0 })),
    };
    const problem = patternProblem(shape);
    if (problem) throw badRequest(problem);
    const members = await this.patternMembers(venueId, staff);
    const now = this.now();
    const pattern = await this.repo.insertPattern({ id: randomUUID(), venueId, ...shape, note: (input.note ?? '').trim(), createdBy: ownerId, createdAt: now, updatedAt: now });
    const today = this.venueToday();
    const { created, skipped } = await this.fillPattern(venueId, pattern, members, dayDiff(shape.startDate, today) > 0 ? today : shape.startDate, Boolean(input.allow_short_rest));
    if (!created.length) {
      await this.repo.deletePattern(pattern.id);
      throw conflict('conflict', { skipped });
    }
    await this.log(venueId, ownerId, 'SHIFT_PATTERN_CREATED', { type: 'shift', id: pattern.id, label: patternLabel(pattern) }, { note: `${created.length}${skipped.length ? ` · skipped ${skipped.length}` : ''}` });
    return { pattern: presentPattern(pattern), shifts: await this.presentShifts(created), created_count: created.length, skipped };
  }

  private async venuePattern(venueId: string, patternId: string): Promise<PatternRow> {
    const p = await this.repo.pattern(patternId);
    if (!p || p.venueId !== venueId) throw notFound('not_found');
    return p;
  }

  /**
   * Changes a series from a day on (today at the earliest): hours, people (with their phase), its end or
   * note. Shifts that stay the same keep their confirmation; changed or dropped ones are replaced, each
   * new one checked like a single shift. Days before `from_date` are left as they are.
   */
  async updatePattern(ownerId: string, id: string, patternId: string, patch: PatternPatch) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.shifts_manage');
    const p = await this.venuePattern(venueId, patternId);
    const today = this.venueToday();
    const asked = (patch.from_date ?? today).trim();
    if (!validDate(asked)) throw badRequest('invalid_date');
    const from = dayDiff(asked, today) > 0 ? today : asked;
    const next = {
      ...p,
      startTime: (patch.start_time ?? p.startTime).trim(),
      endTime: (patch.end_time ?? p.endTime).trim(),
      endDate: (patch.end_date ?? p.endDate).trim(),
      note: (patch.note ?? p.note).trim(),
      members: patch.staff ? patch.staff.map((s) => ({ staffId: s.staff_id.trim(), phase: s.phase ?? p.members.find((m) => m.staffId === s.staff_id.trim())?.phase ?? 0 })) : p.members,
    };
    const problem = patternProblem({ ...next, kind: next.kind as 'cycle' | 'weekdays' }, from);
    if (problem) throw badRequest(problem);
    const members = await this.patternMembers(venueId, next.members.map((m) => ({ staff_id: m.staffId })));
    // What the series should hold from `from` on, by person and day.
    const wanted = new Set(members.flatMap((m) => workDays(next, next.members.find((x) => x.staffId === m.id)!.phase, from).map((d) => `${m.id}|${d}`)));
    const keep = new Set<string>();
    const drop: string[] = [];
    for (const s of await this.repo.patternShifts(p.id, from)) {
      const key = `${s.staffId}|${s.date}`;
      if (wanted.has(key) && s.startTime === next.startTime && s.endTime === next.endTime && !keep.has(key)) {
        keep.add(key);
        if (s.note !== next.note) await this.repo.updateShift(s.id, { note: next.note, updatedAt: this.now() });
      } else drop.push(s.id);
    }
    await this.repo.deleteShifts(drop);
    const saved = await this.repo.updatePattern(p.id, { startTime: next.startTime, endTime: next.endTime, endDate: next.endDate, note: next.note, members: next.members, updatedAt: this.now() });
    const { created, skipped } = await this.fillPattern(venueId, saved, members, from, Boolean(patch.allow_short_rest), keep);
    const changes = [
      ['start_time', p.startTime, saved.startTime],
      ['end_time', p.endTime, saved.endTime],
      ['end_date', p.endDate, saved.endDate],
      ['note', p.note, saved.note],
      ['staff', p.members.map((m) => `${m.staffId}:${m.phase}`).join(','), saved.members.map((m) => `${m.staffId}:${m.phase}`).join(',')],
    ]
      .filter(([, a, b]) => a !== b)
      .map(([field, before, after]) => ({ field, before, after }));
    await this.log(venueId, ownerId, 'SHIFT_PATTERN_UPDATED', { type: 'shift', id: p.id, label: patternLabel(saved) }, { changes, note: `from ${from}` });
    return { pattern: presentPattern(saved), shifts: await this.presentShifts(created), kept_count: keep.size, deleted_count: drop.length, created_count: created.length, skipped };
  }

  /**
   * Deletes a series' shifts from a day on (today at the earliest; past days stay for history and pay).
   * From its first day the series itself goes; else it now ends the day before.
   */
  async deletePattern(ownerId: string, id: string, patternId: string, fromRaw?: string) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.shifts_manage');
    const p = await this.venuePattern(venueId, patternId);
    const today = this.venueToday();
    const asked = (fromRaw ?? today).trim() || today;
    if (!validDate(asked)) throw badRequest('invalid_date');
    const from = dayDiff(asked, today) > 0 ? today : asked;
    const gone = await this.repo.patternShifts(p.id, from);
    await this.repo.deleteShifts(gone.map((s) => s.id));
    const whole = dayDiff(from, p.startDate) >= 0 || !(await this.repo.patternShifts(p.id)).length;
    if (whole) await this.repo.deletePattern(p.id);
    else await this.repo.updatePattern(p.id, { endDate: addDays(from, -1), updatedAt: this.now() });
    await this.log(venueId, ownerId, 'SHIFT_PATTERN_DELETED', { type: 'shift', id: p.id, label: patternLabel(p) }, { note: `from ${from} · ${gone.length}` });
    return { ok: true, deleted_count: gone.length, pattern_deleted: whole };
  }

  async deleteShift(ownerId: string, id: string, shiftId: string) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.shifts_manage');
    const s = await this.repo.shift(shiftId);
    if (!s || s.venueId !== venueId) throw notFound('not_found');
    await this.repo.deleteShift(shiftId);
    await this.log(venueId, ownerId, 'SHIFT_DELETED', { type: 'shift', id: shiftId, label: shiftLabel(s) });
    return { ok: true };
  }

  /** Gives the shift to another team member; it waits for their confirmation again. */
  async swap(ownerId: string, id: string, shiftId: string, newStaffId: string) {
    const venueId = await this.access.requireCapability(ownerId, id, 'venue.shifts_manage');
    const s = await this.repo.shift(shiftId);
    if (!s || s.venueId !== venueId) throw notFound('not_found');
    const m = await this.repo.member(newStaffId);
    if (!m || m.venueId !== venueId || m.id === s.staffId) throw badRequest('bad_request');
    if (!schedulable(m)) throw conflict('staff_inactive');
    const placed = await this.place(m, { date: s.date, start: s.startTime, end: s.endTime }, { exceptId: s.id, allowShortRest: true }, (tx) =>
      this.repo.updateShift(shiftId, { staffId: m.id, staffName: m.name || m.email, role: m.role || s.role, status: 'PENDING', reason: '', updatedAt: this.now() }, tx),
    );
    if (!placed.shift) this.refuse(placed.problem);
    const updated = placed.shift;
    await this.log(venueId, ownerId, 'SHIFT_REASSIGNED', { type: 'shift', id: shiftId, label: shiftLabel(s) }, { changes: [{ field: 'staff', before: s.staffName, after: updated.staffName }] });
    return this.presentOne(updated);
  }

  /** The staff member's own shifts across venues. */
  async myShifts(userId: string) {
    const user = await this.repo.user(userId);
    if (!user) throw notFound('not_found');
    const memberships = await this.repo.membershipsOf(user);
    return this.presentShifts(await this.repo.shiftsOfMembers(memberships.map((m) => m.id)));
  }

  /**
   * Confirm, decline or ask for a swap: the assigned person, the owner or an admin. A decline or swap
   * request remembers the status it replaced (to take it back, `withdraw`) and tells the planners.
   */
  async respond(userId: string, shiftId: string, response: string, reason = '') {
    const user = await this.repo.user(userId);
    if (!user) throw notFound('not_found');
    const status = response.trim().toUpperCase();
    if (!SHIFT_RESPONSES.includes(status)) throw badRequest('bad_request');
    const s = await this.repo.shift(shiftId);
    if (!s) throw notFound('not_found');
    const m = await this.repo.member(s.staffId);
    const assigned = Boolean(m && (m.userId === userId || m.email.toLowerCase() === user.email.toLowerCase()));
    if (!assigned) await this.access.requireCapability(userId, s.venueId, 'venue.shifts_manage');
    // Confirming must not double-book the person with a shift they already confirmed (№30).
    if (status === 'CONFIRMED' && m) {
      const ids = await this.repo.personMemberIds(m);
      const confirmed = await this.repo.shiftsAround(ids, addDays(s.date, -1), addDays(s.date, 1), s.id, ['CONFIRMED']);
      const clash = shiftProblems({ date: s.date, startTime: s.startTime, endTime: s.endTime }, confirmed, '1970-01-01', 0).includes('overlap');
      if (clash) throw conflict('conflict', { reason: 'overlap' });
    }
    const request = status === 'DECLINED' || status === 'SWAP_REQUESTED';
    const before = s.status === 'PENDING' || s.status === 'CONFIRMED' ? s.status : s.statusBeforeRequest || 'PENDING';
    const updated = await this.repo.updateShift(shiftId, {
      status,
      ...(reason.trim() ? { reason: reason.trim() } : {}),
      statusBeforeRequest: request ? before : '',
      updatedAt: this.now(),
    });
    if (s.status !== status) await this.log(s.venueId, userId, 'SHIFT_RESPONDED', { type: 'shift', id: shiftId, label: shiftLabel(s) }, { changes: [{ field: 'status', before: s.status, after: status }], note: reason.trim() });
    if (request && s.status !== status && assigned) await this.tellPlanners(updated, status === 'DECLINED' ? 'SHIFT_DECLINED' : 'SHIFT_SWAP_REQUESTED', userId);
    return this.presentOne(updated);
  }

  /**
   * The person takes back their decline or swap request (PR #49 review): the shift returns to the
   * status it had (waiting or confirmed) if it has not ended and does not clash with what they hold
   * now; the planners are told.
   */
  async withdraw(userId: string, shiftId: string) {
    const user = await this.repo.user(userId);
    if (!user) throw notFound('not_found');
    const s = await this.repo.shift(shiftId);
    if (!s) throw notFound('not_found');
    const m = await this.repo.member(s.staffId);
    const assigned = Boolean(m && (m.userId === userId || m.email.toLowerCase() === user.email.toLowerCase()));
    if (!m || !assigned) throw forbidden();
    if (s.status !== 'DECLINED' && s.status !== 'SWAP_REQUESTED') throw conflict('invalid_status');
    const back = s.statusBeforeRequest || 'PENDING';
    const p = venueLocalParts(this.clock.now());
    const updated = await this.repo.personLocked(m.userId || m.email.toLowerCase(), async (tx) => {
      const ids = await this.repo.personMemberIds(m, tx);
      const others = await this.repo.shiftsAround(ids, addDays(s.date, -1), addDays(s.date, 1), s.id, undefined, tx);
      const problems = shiftProblems(s, others, this.venueToday(), p.hour * 60 + p.minute);
      if (problems.includes('ended') || problems.includes('invalid_time')) throw conflict('shift_ended');
      if (problems.includes('overlap')) throw conflict('conflict', { reason: 'overlap' });
      return this.repo.updateShift(shiftId, { status: back, reason: '', statusBeforeRequest: '', updatedAt: this.now() }, tx);
    });
    await this.log(s.venueId, userId, 'SHIFT_REQUEST_WITHDRAWN', { type: 'shift', id: shiftId, label: shiftLabel(s) }, { changes: [{ field: 'status', before: s.status, after: back }] });
    await this.tellPlanners(updated, 'SHIFT_REQUEST_WITHDRAWN', userId);
    return this.presentOne(updated);
  }
}
