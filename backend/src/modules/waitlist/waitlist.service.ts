import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors/domain-error.js';
import { Clock, formatDbTime } from '../../core/time/time.js';
import { AccountsService } from '../accounts/accounts.service.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { cleanNotes } from '../reservations/domain/rules.js';
import { quotedWaitMinutes } from '../catalog/domain/booking-rules.js';
import { cleanLine, MAX_GUEST_NAME, MAX_WAITLIST_NOTE, normalizePhone } from './domain/contact.js';
import { TableStateRepository } from '../table-state/table-state.repository.js';
import { VenueAccessService } from '../venue-access/venue-access.service.js';
import { type EntryRow, WaitlistRepository } from './waitlist.repository.js';

export type WaitlistInput = { venue_id?: string; guest_name?: string; phone?: string; guests?: number; zone?: string; note?: string; source?: string };

const EMPTY = { ru: '', en: '', ro: '' };
const SOURCES = ['WEB', 'ANDROID', 'IOS', 'HOST'];
/** Minutes a called guest has to come when the venue has not set waitlist_call_min. */
export const DEFAULT_CALL_MIN = 10;
const ZONES: Record<string, string> = {
  '': 'hall', зал: 'hall', hall: 'hall', indoor: 'hall', main: 'hall',
  улица: 'street', street: 'street', outside: 'street',
  терраса: 'terrace', terrace: 'terrace', patio: 'terrace', veranda: 'terrace', веранда: 'terrace',
  сад: 'garden', garden: 'garden', бар: 'bar', bar: 'bar',
};

/** Floor zone slug (normalizeZone in Go). */
export function normalizeZone(zone = ''): string {
  const z = zone.trim().toLowerCase();
  if (z in ZONES) return ZONES[z];
  return z.replace(/[^a-z0-9_-]/g, '') || 'hall';
}

/**
 * Virtual queue of a venue: guests join remotely when nothing is free, hosts add
 * walk-ins and call, seat or close entries from the stand.
 */
@Injectable()
export class WaitlistService {
  constructor(
    private readonly repo: WaitlistRepository,
    private readonly catalog: CatalogService,
    private readonly accounts: AccountsService,
    private readonly access: VenueAccessService,
    private readonly tableState: TableStateRepository,
    private readonly notifications: NotificationsService,
    private readonly clock: Clock,
  ) {}

  /** Entries as JSON with position, quoted wait, table number and venue name. */
  private async present(entries: EntryRow[]) {
    const venueIds = [...new Set(entries.map((e) => e.venueId))];
    const [facts, queues, numbers] = await Promise.all([
      this.repo.venueFacts(venueIds),
      this.repo.waitingOf(venueIds),
      this.repo.tableNumbers([...new Set(entries.map((e) => e.tableId).filter(Boolean))]),
    ]);
    return entries.map((e) => {
      const venue = facts.find((f) => f.id === e.venueId);
      let position = 0;
      let quoted = 0;
      if (e.status === 'WAITING' && venue) {
        const idx = queues.filter((q) => q.venueId === e.venueId).findIndex((q) => q.id === e.id);
        if (idx >= 0) {
          position = idx + 1;
          // Real turnover of the venue's tables (BACKEND_TASKS №56), not the hold time.
          quoted = quotedWaitMinutes(position, venue.freeTables, venue.tableCount, venue.turnoverMin);
        }
      }
      const number = numbers.find((n) => n.id === e.tableId)?.number ?? 0;
      return {
        id: e.id,
        venue_id: e.venueId,
        ...(e.userId ? { user_id: e.userId } : {}),
        guest_name: e.guestName,
        ...(e.phone ? { phone: e.phone } : {}),
        guests: e.guests,
        ...(e.zone ? { zone: e.zone } : {}),
        ...(e.note ? { note: e.note } : {}),
        status: e.status,
        source: e.source,
        ...(e.tableId ? { table_id: e.tableId } : {}),
        created_at: formatDbTime(e.createdAt),
        ...(e.notifiedAt ? { notified_at: formatDbTime(e.notifiedAt) } : {}),
        ...(e.seatedAt ? { seated_at: formatDbTime(e.seatedAt) } : {}),
        ...(e.closedAt ? { closed_at: formatDbTime(e.closedAt) } : {}),
        ...(position ? { position } : {}),
        ...(quoted ? { quoted_wait_min: quoted } : {}),
        ...(number ? { table_number: number } : {}),
        venue_name: venue?.name ?? EMPTY,
      };
    });
  }

  private async one(id: string) {
    return (await this.present([(await this.repo.byId(id))!]))[0];
  }

  /** Staff, owner or admin of the venue, else 400 / 403 like gateStaffVenue. */
  async gate(userId: string, venueId?: string): Promise<string> {
    await this.access.requireStaff(userId, venueId, 'floor.waitlist');
    return venueId!;
  }

  /** A guest joins (userId set), or a host adds a walk-in (userId empty, source HOST). */
  async join(userId: string, input: WaitlistInput) {
    const venue = input.venue_id ? await this.catalog.publishedVenue(input.venue_id) : undefined;
    if (!venue) throw notFound('not_found');
    const guests = input.guests && input.guests > 0 ? input.guests : 2;
    if (guests > 30) throw badRequest('bad_request');
    let name = cleanLine(input.guest_name ?? '');
    if (name.length > MAX_GUEST_NAME) throw badRequest('name_too_long');
    const phone = normalizePhone(input.phone ?? '');
    if (phone === undefined) throw badRequest('invalid_phone');
    const note = cleanNotes(input.note ?? '');
    if (note.length > MAX_WAITLIST_NOTE) throw badRequest('notes_too_long');
    if (userId) {
      if (await this.repo.hasActive(userId, venue.id)) throw conflict('conflict');
      const user = await this.accounts.user(userId).catch(() => undefined);
      if (!user) throw notFound('not_found');
      name ||= `${user.firstName} ${user.lastName}`.trim() || user.email;
    }
    if (!name) throw badRequest('bad_request');
    const source = (input.source ?? '').trim().toUpperCase();
    const id = randomUUID();
    await this.repo.insert({
      id,
      venueId: venue.id,
      userId,
      guestName: name,
      phone,
      guests,
      zone: normalizeZone(input.zone),
      note,
      status: 'WAITING',
      source: SOURCES.includes(source) ? source : 'WEB',
      createdAt: this.clock.now().toISOString(),
    });
    return this.one(id);
  }

  async mine(userId: string) {
    return this.present(await this.repo.byUser(userId));
  }

  async leave(userId: string, id: string) {
    await this.repo.transaction(async (tx) => {
      const e = await this.repo.lock(tx, id);
      if (!e) throw notFound('not_found');
      if (e.userId !== userId) throw forbidden();
      if (e.status === 'SEATED') throw conflict('conflict');
      const now = this.clock.now();
      await this.repo.update(tx, id, { tableId: '', status: 'LEFT', closedAt: now.toISOString() });
      // A table held for the guest who left is released.
      await this.tableState.refresh(tx, [e.tableId], now);
    });
    return this.one(id);
  }

  /** Host stand: active queue first (ready, then waiting), then entries closed in the last 6 h. */
  async forVenue(venueId: string) {
    if (!(await this.catalog.publishedVenue(venueId))) throw notFound('not_found');
    const order = (s: string) => (s === 'READY' ? 0 : s === 'WAITING' ? 1 : 2);
    const rows = (await this.repo.forVenue(venueId, new Date(this.clock.now().getTime() - 6 * 3600_000))).sort(
      (a, b) => order(a.status) - order(b.status) || a.createdAt.localeCompare(b.createdAt),
    );
    return this.present(rows);
  }

  /** The entry, after checking the user may work its venue. */
  async gateEntry(userId: string, id: string): Promise<EntryRow> {
    const e = await this.repo.byId(id);
    if (!e) throw notFound('not_found');
    await this.gate(userId, e.venueId);
    return e;
  }

  /** "Table ready": the guest is called and the table held so the floor stops offering it. */
  async notify(id: string, tableId = '') {
    let publish: () => void = () => {};
    await this.repo.transaction(async (tx) => {
      const e = await this.repo.lock(tx, id);
      if (!e) throw notFound('not_found');
      if (e.status !== 'WAITING') throw conflict('conflict');
      if (tableId) {
        const t = await this.repo.lockTable(tx, tableId);
        if (!t || t.venueId !== e.venueId) throw notFound('not_found');
        if (t.status !== 'FREE') throw conflict('table_not_free');
      }
      const now = this.clock.now();
      await this.repo.update(tx, id, { status: 'READY', notifiedAt: now.toISOString(), ...(tableId ? { tableId } : {}) });
      // The READY entry holds the table (RESERVED, no booking).
      await this.tableState.refresh(tx, [tableId], now);
      // A guest with an account is told in the app; one at the door is called by the host (no SMS provider yet).
      if (e.userId) publish = await this.notifications.notify('WAITLIST_READY', [e.userId], { venueId: e.venueId, at: now }, tx);
    });
    publish();
    return this.one(id);
  }

  /** Seats the guest and occupies the table (a booking's table only by its own guest). */
  async seat(id: string, tableId = '') {
    await this.repo.transaction(async (tx) => {
      const e = await this.repo.lock(tx, id);
      if (!e) throw notFound('not_found');
      if (e.status === 'SEATED') throw conflict('conflict');
      const tid = tableId || e.tableId;
      if (!tid) throw badRequest('bad_request');
      const t = await this.repo.lockTable(tx, tid);
      if (!t || t.venueId !== e.venueId) throw notFound('not_found');
      if (t.status === 'OCCUPIED' || (t.status === 'RESERVED' && t.reservationId)) throw conflict('table_not_free');
      const now = this.clock.now();
      // A session (the guest's account, or none for a guest at the door) keeps the table occupied until staff free it.
      await this.tableState.seat(tx, { venueId: e.venueId, tableId: tid, userId: e.userId, reservationId: null }, now);
      await this.repo.update(tx, id, { tableId: tid, status: 'SEATED', seatedAt: now.toISOString(), closedAt: now.toISOString() });
      // A table held for the guest but not used is released.
      await this.tableState.refresh(tx, [tid, e.tableId], now);
    });
    return this.one(id);
  }

  /** Drops the guest (LEFT or EXPIRED) and frees a table held for them. */
  async close(id: string, status = 'LEFT') {
    if (status !== 'LEFT' && status !== 'EXPIRED') throw badRequest('bad_request');
    await this.repo.transaction(async (tx) => {
      const e = await this.repo.lock(tx, id);
      if (!e) throw notFound('not_found');
      if (e.status === 'SEATED') throw conflict('conflict');
      const now = this.clock.now();
      await this.repo.update(tx, id, { tableId: '', status, closedAt: now.toISOString() });
      await this.tableState.refresh(tx, [e.tableId], now);
    });
    return this.one(id);
  }

  /**
   * Called guests who did not come within the venue's call time (waitlist_call_min, default 10)
   * expire: the table they held is free again and a guest with an account is told. Run every minute.
   */
  async expireCalls(): Promise<number> {
    const now = this.clock.now();
    let expired = 0;
    for (const id of await this.repo.overdueCalls(now, DEFAULT_CALL_MIN)) {
      const publish = await this.repo.transaction(async (tx) => {
        const e = await this.repo.lock(tx, id);
        if (!e || e.status !== 'READY') return undefined;
        await this.repo.update(tx, id, { status: 'EXPIRED', tableId: '', closedAt: now.toISOString() });
        await this.tableState.refresh(tx, [e.tableId], now);
        return e.userId ? this.notifications.notify('WAITLIST_EXPIRED', [e.userId], { venueId: e.venueId, at: now }, tx) : () => {};
      });
      if (publish) {
        publish();
        expired++;
      }
    }
    return expired;
  }
}
