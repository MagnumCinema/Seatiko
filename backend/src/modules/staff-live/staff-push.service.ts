import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Interval } from '@nestjs/schedule';
import { Clock, VENUE_TIME_ZONE, venueLocalParts } from '../../core/time/time.js';
import { type PushPayload, PushSender } from '../../integrations/messaging/push-sender.js';
import { OrdersRepository } from '../orders/orders.repository.js';
import { addDays } from '../staff-team/domain/shift-rules.js';
import { type Capability, VenueAccessService } from '../venue-access/venue-access.service.js';
import { orderReadyCopy, type PushLocale, pushLocale, seatDueCopy, shiftRequestCopy, shiftWhen, waiterCallCopy } from './domain/push-copy.js';
import { pickRecipients } from './domain/recipients.js';
import {
  ORDER_READY,
  type OrderReadyEvent,
  SHIFT_REQUEST,
  type ShiftRequestEvent,
  WAITER_CALLED,
  type WaiterCalledEvent,
} from './staff-live.events.js';
import { StaffLiveRepository } from './staff-live.repository.js';

type Copy = (locale: PushLocale) => { title: string; body?: string };

/**
 * Browser push to the team (BACKEND_TASKS №55): a new waiter call and an order ready to the floor on
 * shift (floor.calls), a free table for the next party in the queue to the hosts (floor.waitlist), a
 * declined shift or swap request to those who plan shifts (also in the app, StaffTeamService). Each
 * text is in the recipient's language. A failure never reaches the action that caused it.
 */
@Injectable()
export class StaffPushService {
  private readonly logger = new Logger(StaffPushService.name);

  constructor(
    private readonly repo: StaffLiveRepository,
    private readonly access: VenueAccessService,
    private readonly orders: OrdersRepository,
    private readonly push: PushSender,
    private readonly clock: Clock,
  ) {}

  /** The people on shift at the venue who may do `capability` (else everyone who may), minus `exclude`. */
  async floorRecipients(venueId: string, capability: Capability, exclude = ''): Promise<string[]> {
    const capable = await this.access.usersWith(venueId, capability);
    const p = venueLocalParts(this.clock.now());
    const today = `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
    const [members, shifts] = await Promise.all([this.repo.members(venueId), this.repo.shiftsOn(venueId, [addDays(today, -1), today])]);
    return pickRecipients(capable, members, shifts, today, p.hour * 60 + p.minute, exclude);
  }

  /** Sends one push per subscribed browser of each recipient; returns how many were handed over. */
  async send(userIds: string[], base: Omit<PushPayload, 'title' | 'body'>, copy: Copy): Promise<number> {
    const subs = await this.repo.subscriptionsOf(userIds);
    if (!subs.length) return 0;
    const locales = await this.repo.locales([...new Set(subs.map((s) => s.userId))]);
    let sent = 0;
    for (const s of subs) {
      const text = copy(pushLocale(locales.get(s.userId)));
      const receipt = await this.push.send({ target: s, payload: { ...base, title: text.title, ...(text.body ? { body: text.body } : {}) }, userId: s.userId });
      if (receipt.status === 'SENT' || receipt.status === 'LOGGED') {
        await this.repo.delivered(s.id, this.clock.now().toISOString());
        sent++;
      } else await this.repo.failed(s.id, receipt.status === 'GONE');
    }
    return sent;
  }

  private async safely(what: string, fn: () => Promise<unknown>) {
    try {
      await fn();
    } catch (error) {
      this.logger.error(`push ${what}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  @OnEvent(WAITER_CALLED, { async: true })
  async onWaiterCalled(e: WaiterCalledEvent) {
    await this.safely('waiter call', async () => {
      const [table] = await this.repo.tableNumbers([e.tableId]);
      const to = await this.floorRecipients(e.venueId, 'floor.calls');
      await this.send(to, { kind: 'WAITER_CALL', venue_id: e.venueId, url: `/staff?venue=${encodeURIComponent(e.venueId)}&tab=calls`, tag: `call-${e.callId}`, data: { call_id: e.callId } }, (l) =>
        waiterCallCopy(l, table?.number ?? 0, e.reason),
      );
    });
  }

  @OnEvent(ORDER_READY, { async: true })
  async onOrderReady(e: OrderReadyEvent) {
    await this.safely('order ready', async () => {
      const order = await this.orders.byId(e.orderId);
      if (!order) return;
      const where = (await this.orders.tablesOf([order])).get(order.id);
      const to = await this.floorRecipients(e.venueId, 'floor.calls', e.actorId);
      await this.send(to, { kind: 'ORDER_READY', venue_id: e.venueId, url: `/staff?venue=${encodeURIComponent(e.venueId)}&tab=orders`, tag: `order-${e.orderId}`, data: { order_id: e.orderId } }, (l) =>
        orderReadyCopy(l, where?.numbers ?? []),
      );
    });
  }

  @OnEvent(SHIFT_REQUEST, { async: true })
  async onShiftRequest(e: ShiftRequestEvent) {
    await this.safely('shift request', async () => {
      const to = (await this.access.usersWith(e.venueId, 'venue.shifts_manage')).filter((id) => id !== e.actorId);
      const when = shiftWhen(e.at, VENUE_TIME_ZONE);
      await this.send(to, { kind: e.kind, venue_id: e.venueId, url: `/cabinet?venue=${encodeURIComponent(e.venueId)}&tab=schedule`, tag: `shift-${e.shiftId}`, data: { shift_id: e.shiftId } }, (l) =>
        shiftRequestCopy(l, e.kind, e.staffName, when),
      );
    });
  }

  /** Every minute: the next party in a queue that a free table fits — the hosts on shift are told once. */
  @Interval('waitlist-seat-alert', 60_000)
  async alertSeatable(): Promise<number> {
    let alerted = 0;
    await this.safely('waitlist', async () => {
      for (const a of await this.repo.claimSeatAlerts(this.clock.now().toISOString())) {
        const to = await this.floorRecipients(a.venueId, 'floor.waitlist');
        await this.send(to, { kind: 'WAITLIST_SEAT_DUE', venue_id: a.venueId, url: `/staff?venue=${encodeURIComponent(a.venueId)}&tab=waitlist`, tag: `waitlist-${a.id}`, data: { entry_id: a.id } }, (l) =>
          seatDueCopy(l, a.guestName, a.guests),
        );
        alerted++;
      }
    });
    return alerted;
  }
}
