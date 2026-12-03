// The venue journal (BACKEND_TASKS №33): one append-only feed of what owners, staff, guests and the
// system did to a venue. Services record in the same transaction as the action itself.
import { randomUUID } from 'node:crypto';
import { Controller, Get, Global, Injectable, Module, Query } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { inArray, or, sql } from 'drizzle-orm';
import { type AuthUser, CurrentUser, Roles } from '../../core/auth/auth.decorators.js';
import { badRequest } from '../../core/errors/domain-error.js';
import { formatDbTime, VENUE_TIME_ZONE, venueLocalTime } from '../../core/time/time.js';
import type { Database } from '../../database/database.module.js';
import { type ActivityChange, applications, venueActivities } from '../../database/schema/index.js';
import { VenueAccessService } from '../venue-access/venue-access.service.js';

export type ActivityTarget = 'reservation' | 'table' | 'menu_item' | 'staff' | 'role' | 'shift' | 'rules' | 'qr' | 'payroll' | 'order' | 'waitlist';
export type Db = Pick<Database, 'select' | 'insert' | 'execute'>;

export type ActivityInput = {
  venueId: string;
  /** Who did it; '' = the system (jobs). */
  actorId: string;
  action: string;
  target: { type: ActivityTarget; id?: string; label?: string };
  changes?: ActivityChange[];
  note?: string;
};

/** Fields whose values differ between two snapshots, as journal changes ("было → стало"). */
export function changesOf(before: Record<string, unknown>, after: Record<string, unknown>, fields?: string[]): ActivityChange[] {
  const keys = fields ?? [...new Set([...Object.keys(before), ...Object.keys(after)])];
  return keys
    .filter((k) => after[k] !== undefined && JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null))
    .map((k) => ({ field: k, before: before[k] ?? null, after: after[k] ?? null }));
}

/** A booking as one readable line that stays meaningful later: "30.11 19:00 · 4 · №5". */
export function bookingLabel(reservedFor: Date | string, guests: number, tableNumbers: number[] = []): string {
  const at = new Intl.DateTimeFormat('ru-RU', { timeZone: VENUE_TIME_ZONE, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(new Date(reservedFor))
    .replace(',', '');
  return [at, String(guests), tableNumbers.length ? `№${tableNumbers.join('+')}` : ''].filter(Boolean).join(' · ');
}

const ROLE_ALIASES: Record<string, string> = { restaurant: 'owner' };

@Injectable()
export class VenueActivityService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly access: VenueAccessService,
  ) {}

  /** Appends one entry outside a transaction (single-statement actions). */
  log(input: ActivityInput): Promise<void> {
    return this.record(this.db, input);
  }

  /** Appends one entry; the actor's role at this venue and name are taken from the database. */
  async record(db: Db, input: ActivityInput): Promise<void> {
    const actor = input.actorId ? await this.actor(db, input.actorId, input.venueId) : { role: 'system', name: '' };
    await db.insert(venueActivities).values({
      id: randomUUID(),
      venueId: input.venueId,
      actorUserId: input.actorId,
      actorRole: actor.role,
      actorName: actor.name,
      action: input.action,
      targetType: input.target.type,
      targetId: input.target.id ?? '',
      targetLabel: input.target.label ?? '',
      changes: input.changes ?? [],
      note: input.note ?? '',
    });
  }

  private async actor(db: Db, userId: string, venueId: string): Promise<{ role: string; name: string }> {
    const rows = await db.execute<{ role: string; name: string; owner: boolean; staff: boolean }>(sql`
      select u.role,
        coalesce(nullif(trim(u.display_name), ''), nullif(trim(u.first_name || ' ' || u.last_name), ''), u.email) as name,
        exists (select 1 from applications a where a.owner_user_id = u.id and (a.venue_id = ${venueId} or a.id = ${venueId})) as owner,
        exists (select 1 from staff_members s where s.venue_id = ${venueId} and s.status = 'ACTIVE' and s.user_id = u.id) as staff
      from users u where u.id = ${userId}`);
    const u = rows.rows[0];
    if (!u) return { role: 'system', name: '' };
    const role = u.role === 'admin' ? 'admin' : u.owner ? 'owner' : u.staff ? 'staff' : 'guest';
    return { role, name: u.name ?? '' };
  }

  /**
   * The feed for an owner, a member whose role has `venue.audit` (their venues) or an admin (all),
   * newest first, with the application journal (profile, photos, moderation, change requests) merged in.
   * `cursor` continues after the last entry.
   */
  async feed(userId: string, q: FeedQuery) {
    let venueIds: string[] | undefined;
    if (q.venueId) {
      await this.access.requireCapability(userId, q.venueId, 'venue.audit');
      venueIds = await this.withApplications([q.venueId]);
    } else {
      const allowed = await this.access.venuesWith(userId, 'venue.audit');
      venueIds = allowed && (await this.withApplications(allowed));
    }
    if (venueIds && !venueIds.length) return { activity: [] };
    const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
    const cursor = q.cursor ? decodeCursor(q.cursor) : undefined;
    const rows = await this.db.execute<FeedRow>(sql`
      select * from (
        select id, venue_id, actor_user_id, actor_role, actor_name, action, target_type, target_id, target_label, changes, note,
          created_at::text as created_at, 'venue' as source, '' as change_request_id
        from venue_activities
        union all
        select aa.id, coalesce(a.venue_id, a.id), aa.actor_user_id, aa.actor_role,
          coalesce(nullif(trim(u.display_name), ''), nullif(trim(u.first_name || ' ' || u.last_name), ''), u.email, ''),
          aa.action, 'profile', a.id, a.name->>'ru',
          -- Entries since №34 carry "was → became"; older ones only the names of the fields.
          case when jsonb_array_length(aa.changes) > 0 then aa.changes
            else (select coalesce(jsonb_agg(jsonb_build_object('field', f, 'before', null, 'after', null)), '[]'::jsonb) from unnest(aa.changed_fields) f) end,
          aa.note, aa.created_at::text, 'profile', aa.change_request_id
        from application_activities aa join applications a on a.id = aa.application_id left join users u on u.id = aa.actor_user_id
      ) feed
      where true
        ${venueIds ? sql`and venue_id in ${venueIds}` : sql``}
        ${q.from ? sql`and created_at::timestamptz >= ${q.from.toISOString()}` : sql``}
        ${q.to ? sql`and created_at::timestamptz < ${q.to.toISOString()}` : sql``}
        ${q.actor ? sql`and actor_user_id = ${q.actor}` : sql``}
        ${q.type ? sql`and action like ${`${q.type.toUpperCase()}%`}` : sql``}
        ${q.targetType ? sql`and target_type = ${q.targetType}` : sql``}
        ${q.targetId ? sql`and target_id = ${q.targetId}` : sql``}
        ${
          q.q || q.actions?.length
            ? sql`and (
                false
                ${
                  q.q
                    ? sql`or target_label ilike ${`%${q.q}%`}
                      or note ilike ${`%${q.q}%`}
                      or actor_name ilike ${`%${q.q}%`}
                      or action ilike ${`%${q.q}%`}
                      or changes::text ilike ${`%${q.q}%`}`
                    : sql``
                }
                ${q.actions?.length ? sql`or action in ${q.actions}` : sql``}
              )`
            : sql``
        }
        ${cursor ? sql`and (created_at::timestamptz, id) < (${cursor.at}::timestamptz, ${cursor.id})` : sql``}
      order by created_at::timestamptz desc, id desc
      limit ${limit + 1}`);
    const page = rows.rows.slice(0, limit);
    const last = page.at(-1);
    return {
      activity: page.map((r) => ({
        id: r.id,
        venue_id: r.venue_id,
        actor: { user_id: r.actor_user_id, role: ROLE_ALIASES[r.actor_role] ?? r.actor_role, name: r.actor_name },
        action: r.action,
        target_type: r.target_type,
        ...(r.target_id ? { target_id: r.target_id } : {}),
        ...(r.target_label ? { target_label: r.target_label } : {}),
        changes: r.changes ?? [],
        ...(r.note ? { note: r.note } : {}),
        ...(r.change_request_id ? { change_request_id: r.change_request_id } : {}),
        source: r.source,
        created_at: formatDbTime(r.created_at),
      })),
      ...(rows.rows.length > limit && last ? { next_cursor: encodeCursor(last.created_at, last.id) } : {}),
    };
  }

  /** An application id and its published venue id name the same venue: the ids with their pairs. */
  private async withApplications(ids: string[]): Promise<string[]> {
    if (!ids.length) return [];
    const apps = await this.db
      .select({ id: applications.id, venueId: applications.venueId })
      .from(applications)
      .where(or(inArray(applications.id, ids), inArray(applications.venueId, ids)));
    return [...new Set([...ids, ...apps.flatMap((a) => [a.id, ...(a.venueId ? [a.venueId] : [])])])];
  }
}

type FeedRow = {
  id: string;
  venue_id: string;
  actor_user_id: string;
  actor_role: string;
  actor_name: string;
  action: string;
  target_type: string;
  target_id: string;
  target_label: string;
  changes: ActivityChange[];
  note: string;
  created_at: string;
  source: 'venue' | 'profile';
  change_request_id: string;
};

export type FeedQuery = {
  venueId?: string;
  from?: Date;
  to?: Date;
  actor?: string;
  type?: string;
  targetType?: string;
  targetId?: string;
  q?: string;
  /** Exact action codes matched from localized labels on the client (OR'd with `q`). */
  actions?: string[];
  cursor?: string;
  limit?: number;
};

const encodeCursor = (at: string, id: string) => Buffer.from(`${at}|${id}`).toString('base64url');
function decodeCursor(raw: string): { at: string; id: string } {
  const [at, id] = Buffer.from(raw, 'base64url').toString().split('|');
  // `at` is Postgres text ("2026-12-01 05:12:33.123456+00"); formatDbTime reads it with its microseconds.
  let valid = false;
  try {
    valid = Boolean(at && id) && !Number.isNaN(new Date(formatDbTime(at)).getTime());
  } catch {
    valid = false;
  }
  if (!valid) throw badRequest('invalid_cursor');
  return { at, id };
}

/** A venue-local day (YYYY-MM-DD) as the instant it starts, `days` later; 400 invalid_date. */
function dayStart(raw: string, days = 0): Date {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(raw);
  if (!m) throw badRequest('invalid_date');
  return venueLocalTime(Number(m[1]), Number(m[2]), Number(m[3]) + days, 0);
}

/** GET /restaurant/activity: the venue journal for owners, members with `venue.audit` and admins. */
@Roles('staff', 'restaurant', 'admin')
@Controller('api/v1/restaurant')
export class VenueActivityController {
  constructor(private readonly activity: VenueActivityService) {}

  @Get('activity')
  async feed(@CurrentUser() user: AuthUser, @Query() q: Record<string, string | undefined>) {
    const limit = q.limit === undefined ? undefined : Number(q.limit);
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 200)) throw badRequest('invalid_limit');
    const actions = (q.actions ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    return this.activity.feed(user.id, {
      venueId: q.venue_id || undefined,
      from: q.from ? dayStart(q.from) : undefined,
      to: q.to ? dayStart(q.to, 1) : undefined,
      actor: q.actor || undefined,
      type: q.type || undefined,
      targetType: q.target_type || undefined,
      targetId: q.target_id || undefined,
      q: q.q?.trim() || undefined,
      ...(actions.length ? { actions } : {}),
      cursor: q.cursor || undefined,
      limit,
    });
  }
}

/** The venue journal: recorded by every module that changes a venue, read by its owner and managers. */
@Global()
@Module({ providers: [VenueActivityService], controllers: [VenueActivityController], exports: [VenueActivityService] })
export class VenueActivityModule {}
