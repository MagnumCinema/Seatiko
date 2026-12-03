import { Controller, Get, Global, Injectable, Module } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, or } from 'drizzle-orm';
import { type AuthUser, CurrentUser } from '../../core/auth/auth.decorators.js';
import { badRequest, forbidden } from '../../core/errors/domain-error.js';
import type { Database } from '../../database/database.module.js';
import { applications, staffMembers, users, venueRoles, venues } from '../../database/schema/index.js';
import { type Capability, CO_OWNER_ROLE, PRESET_ROLES, ROLE_PERMISSIONS } from '../venue-roles/domain/role-presets.js';

export type { Capability } from '../venue-roles/domain/role-presets.js';

/** A member whose role the venue no longer has works like a waiter. */
const FALLBACK_PERMISSIONS = PRESET_ROLES.waiter.permissions;

/** How a user stands at a venue (BACKEND_TASKS №20). */
export type VenueStanding = { venueId: string; role: 'admin' | 'owner' | 'staff'; permissions: Set<string> };

/** How a user may act for a venue, as staffActorLocked in Go. */
export type StaffRole = 'admin' | 'manager' | 'waiter';
export type StaffActor = { user: typeof users.$inferSelect; role: StaffRole };

/**
 * Who may work a venue: admins, the owner (restaurant role, own application or its
 * published venue) and active staff members (by user id or invited email).
 */
@Injectable()
export class VenueAccessService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** The owner's application or its venue is this venue (ownerCanManageVenueLocked). */
  async ownerCanManage(ownerId: string, venueId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: applications.id })
      .from(applications)
      .where(and(eq(applications.ownerUserId, ownerId), or(eq(applications.venueId, venueId), eq(applications.id, venueId))))
      .limit(1);
    return Boolean(row);
  }

  /** An application id stands for its published venue (resolveVenueIDLocked). */
  async resolveVenueId(id: string): Promise<string> {
    const [app] = await this.db.select({ venueId: applications.venueId }).from(applications).where(eq(applications.id, id));
    return app?.venueId || id;
  }

  /**
   * An active member of the venue's team, by account only: an email (which changes without
   * verification) never stands for a member — the invitation links the account when accepted.
   */
  async isActiveStaff(user: { id: string }, venueId: string): Promise<boolean> {
    return (await this.membership(user.id, venueId)) !== undefined;
  }

  private async membership(userId: string, venueId: string): Promise<{ role: string } | undefined> {
    const [row] = await this.db
      .select({ role: staffMembers.role })
      .from(staffMembers)
      .where(and(eq(staffMembers.venueId, venueId), eq(staffMembers.status, 'ACTIVE'), eq(staffMembers.userId, userId)))
      .limit(1);
    return row;
  }

  /** What a member's role allows at the venue; a role the venue no longer has falls back to a waiter's. */
  private async rolePermissions(venueId: string, roleKey: string): Promise<string[]> {
    if (roleKey === CO_OWNER_ROLE) return [...ROLE_PERMISSIONS];
    const [role] = await this.db
      .select({ permissions: venueRoles.permissions })
      .from(venueRoles)
      .where(and(eq(venueRoles.venueId, venueId), eq(venueRoles.key, roleKey)))
      .limit(1);
    return role ? role.permissions : FALLBACK_PERMISSIONS;
  }

  /** The user's standing at a venue (or its application), or undefined when they have none. */
  async standing(userId: string, venueOrAppId: string): Promise<VenueStanding | undefined> {
    const [user] = await this.db.select({ role: users.role }).from(users).where(eq(users.id, userId));
    if (!user) return undefined;
    const venueId = await this.resolveVenueId(venueOrAppId);
    const all = new Set<string>(ROLE_PERMISSIONS);
    if (user.role === 'admin') return { venueId, role: 'admin', permissions: all };
    if (await this.ownerCanManage(userId, venueOrAppId)) return { venueId, role: 'owner', permissions: all };
    const member = await this.membership(userId, venueId);
    if (!member) return undefined;
    return { venueId, role: 'staff', permissions: new Set(await this.rolePermissions(venueId, member.role)) };
  }

  /**
   * The venue id when the user may do any of `capabilities` there (admin, owner, or a member whose
   * role allows it); 403 permission_required for a member without it, 403 forbidden for anyone else.
   */
  async requireCapability(userId: string, venueOrAppId: string, ...capabilities: Capability[]): Promise<string> {
    return (await this.requireStanding(userId, venueOrAppId, ...capabilities)).venueId;
  }

  /** As requireCapability, with the standing itself (for checks of what the user may hand out). */
  async requireStanding(userId: string, venueOrAppId: string, ...capabilities: Capability[]): Promise<VenueStanding> {
    const s = await this.standing(userId, venueOrAppId);
    if (!s) throw forbidden();
    if (!capabilities.some((c) => s.permissions.has(c))) throw forbidden('permission_required');
    return s;
  }

  /** Staff routes: 400 venue_id_required without a venue, 403 when the user may not work it (gateStaffVenue) or lacks the capability. */
  async requireStaff(userId: string, venueId?: string, ...capabilities: Capability[]): Promise<StaffActor> {
    if (!venueId) throw badRequest('venue_id_required');
    const actor = await this.staffActor(userId, venueId);
    if (!actor) throw forbidden();
    if (actor.role === 'waiter' && capabilities.length) {
      const member = await this.membership(userId, venueId);
      const permissions = member ? await this.rolePermissions(venueId, member.role) : [];
      if (!capabilities.some((c) => permissions.includes(c))) throw forbidden('permission_required');
    }
    return actor;
  }

  /**
   * Accounts that may do any of `capabilities` at the venue: its owner and active members whose role
   * allows it (admins are not included) — who to tell about something they handle.
   */
  async usersWith(venueOrAppId: string, ...capabilities: Capability[]): Promise<string[]> {
    const venueId = await this.resolveVenueId(venueOrAppId);
    const owners = await this.db
      .select({ id: applications.ownerUserId })
      .from(applications)
      .where(or(eq(applications.venueId, venueId), eq(applications.id, venueOrAppId)));
    const members = await this.db
      .select({ userId: staffMembers.userId, role: staffMembers.role })
      .from(staffMembers)
      .where(and(eq(staffMembers.venueId, venueId), eq(staffMembers.status, 'ACTIVE')));
    const out = owners.map((o) => o.id);
    for (const m of members) {
      if (!m.userId) continue;
      const permissions = await this.rolePermissions(venueId, m.role);
      if (capabilities.some((c) => permissions.includes(c))) out.push(m.userId);
    }
    return [...new Set(out)];
  }

  /** Venues where the user may do any of `capabilities` (owned, or staffed with it); undefined = all (admin). */
  async venuesWith(userId: string, ...capabilities: Capability[]): Promise<string[] | undefined> {
    const [user] = await this.db.select({ role: users.role }).from(users).where(eq(users.id, userId));
    if (user?.role === 'admin') return undefined;
    const owned = await this.db.select({ id: applications.id, venueId: applications.venueId }).from(applications).where(eq(applications.ownerUserId, userId));
    const staffed = await this.db.select({ venueId: staffMembers.venueId, role: staffMembers.role }).from(staffMembers).where(and(eq(staffMembers.userId, userId), eq(staffMembers.status, 'ACTIVE')));
    const allowed: string[] = owned.map((a) => a.venueId || a.id);
    for (const m of staffed) {
      const permissions = await this.rolePermissions(m.venueId, m.role);
      if (capabilities.some((c) => permissions.includes(c))) allowed.push(m.venueId);
    }
    return [...new Set(allowed)];
  }

  /**
   * GET /me/venues (BACKEND_TASKS №36): venues the user owns or works at, with what they may do —
   * for the site header, the cabinet tabs and the staff panel.
   */
  async myVenues(userId: string) {
    const [user] = await this.db.select({ role: users.role }).from(users).where(eq(users.id, userId));
    const owned = await this.db
      .select({ appId: applications.id, venueId: applications.venueId, appName: applications.name, status: applications.status })
      .from(applications)
      .where(eq(applications.ownerUserId, userId));
    const staffed = await this.db
      .select({ venueId: staffMembers.venueId, role: staffMembers.role, name: venues.name, roleName: venueRoles.name, roleColor: venueRoles.color })
      .from(staffMembers)
      .leftJoin(venues, eq(venues.id, staffMembers.venueId))
      .leftJoin(venueRoles, and(eq(venueRoles.venueId, staffMembers.venueId), eq(venueRoles.key, staffMembers.role)))
      .where(and(eq(staffMembers.userId, userId), eq(staffMembers.status, 'ACTIVE')));
    const all = [...ROLE_PERMISSIONS];
    const list = [
      ...owned.map((a) => ({
        venue_id: a.venueId || a.appId,
        application_id: a.appId,
        name: a.appName,
        published: Boolean(a.venueId),
        role: 'owner' as const,
        permissions: all,
      })),
      ...(await Promise.all(
        staffed.map(async (m) => ({
          venue_id: m.venueId,
          name: m.name ?? { ru: '', en: '', ro: '' },
          published: m.name !== null,
          role: 'staff' as const,
          staff_role: { key: m.role, name: m.roleName ?? '', color: m.roleColor ?? '' },
          permissions: await this.rolePermissions(m.venueId, m.role),
        })),
      )),
    ];
    return { admin: user?.role === 'admin', venues: list };
  }

  /** The user and their role at the venue, or undefined when they may not act there. */
  async staffActor(userId: string, venueId: string): Promise<StaffActor | undefined> {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId));
    if (!user) return undefined;
    if (user.role === 'admin') return { user, role: 'admin' };
    if (user.role === 'restaurant' && (await this.ownerCanManage(userId, venueId))) return { user, role: 'manager' };
    if (await this.isActiveStaff(user, venueId)) return { user, role: 'waiter' };
    return undefined;
  }
}

/**
 * A member hands out (or takes away) only what they may do themselves: a role, its permissions or a
 * colleague's role that may do more is 403 permission_required. Owners and admins may hand out anything.
 */
export function assertGrantable(s: VenueStanding, permissions: readonly string[]): void {
  if (s.role === 'staff' && permissions.some((p) => !s.permissions.has(p))) throw forbidden('permission_required');
}

/** What a member may do when the venue no longer has their role. */
export function permissionsOrFallback(permissions: readonly string[] | undefined): readonly string[] {
  return permissions ?? FALLBACK_PERMISSIONS;
}

/** Display name of a staff member for audits (staffDisplayName in Go). */
export function staffDisplayName(u: { displayName: string; firstName: string; lastName: string; email: string }): string {
  return u.displayName.trim() || `${u.firstName} ${u.lastName}`.trim() || u.email;
}

/** GET /me/venues: the venues a signed-in user owns or works at, with their permissions there. */
@Controller('api/v1')
export class MyVenuesController {
  constructor(private readonly access: VenueAccessService) {}

  @Get('me/venues')
  myVenues(@CurrentUser() user: AuthUser) {
    return this.access.myVenues(user.id);
  }
}

@Global()
@Module({ providers: [VenueAccessService], controllers: [MyVenuesController], exports: [VenueAccessService] })
export class VenueAccessModule {}
