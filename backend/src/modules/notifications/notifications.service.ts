import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Observable, Subject, filter } from 'rxjs';
import { Clock, formatDbTime } from '../../core/time/time.js';
import { type Db, MAX_NOTIFICATIONS_PER_USER, type NotificationRow, NotificationsRepository } from './notifications.repository.js';

/** Notification kinds (APP_LOGIC §13); clients localise by kind. */
export type NotificationKind =
  | 'PREORDER_CREATED'
  | 'PREORDER_UPDATED'
  | 'PREORDER_CANCELLED'
  | 'PREORDER_PREPARING'
  | 'PREORDER_ADULT_REMOVED'
  | 'PREORDER_AGE_REFUSED'
  | 'ADULT_GRANTED'
  | 'ADULT_REVOKED'
  /** The venue cancelled the guest's booking (the reason is on the booking). */
  | 'RESERVATION_CANCELLED'
  /** The guest did not come: the booking became a no-show. */
  | 'RESERVATION_NO_SHOW'
  /** To the venue's owners and staff: a booking waits for confirmation. */
  | 'RESERVATION_PENDING'
  /** To the guest: the venue confirmed the booking. */
  | 'RESERVATION_CONFIRMED'
  /** To the guest: the venue declined the booking, or did not confirm it in time (the reason is on the booking). */
  | 'RESERVATION_DECLINED'
  /** To a waitlist guest: your table is ready, come to the host. */
  | 'WAITLIST_READY'
  /** To a waitlist guest: the call expired (you did not come in time). */
  | 'WAITLIST_EXPIRED'
  /** To the venue's staff: a walk-in must free a table now for its booking (BACKEND_TASKS №43). */
  | 'TABLE_RELEASE_DUE'
  /** To a walk-in: the booked guest is late, you may stay longer (`at` = the new time). */
  | 'TABLE_RELEASE_EXTENDED'
  /** To the recipient: a venue is offered to them (BACKEND_TASKS №21). */
  | 'OWNERSHIP_TRANSFER_OFFERED'
  /** To the recipient: the owner withdrew the offer. */
  | 'OWNERSHIP_TRANSFER_CANCELLED'
  /** To the previous owner: the recipient took the venue over. */
  | 'OWNERSHIP_TRANSFER_ACCEPTED'
  /** To the owner: the recipient declined. */
  | 'OWNERSHIP_TRANSFER_DECLINED'
  // To the owner, about moderation (BACKEND_TASKS №76); `application_id` is set, `note` holds the reason.
  /** The application is approved (publication comes next). */
  | 'APPLICATION_APPROVED'
  /** The application is rejected; `note` = the reject reason. */
  | 'APPLICATION_REJECTED'
  /** The venue is live on the site. */
  | 'APPLICATION_PUBLISHED'
  /** A profile change request is approved and applied; `note` = the moderator's note, if any. */
  | 'CHANGE_REQUEST_APPROVED'
  /** A profile change request is rejected; `note` = the moderator's note. */
  | 'CHANGE_REQUEST_REJECTED'
  /** An admin took the venue off the site (BACKEND_TASKS №78); `note` = the reason. */
  | 'VENUE_SUSPENDED'
  /** The venue is back on the site. */
  | 'VENUE_RESTORED'
  /** An admin paused or resumed online booking of the venue (BACKEND_TASKS №82); `note` = the reason. */
  | 'BOOKING_PAUSED_BY_ADMIN'
  | 'BOOKING_RESUMED_BY_ADMIN'
  /** To the guest: the venue cancelled their order (the reason is on the order, BACKEND_TASKS №52). */
  | 'ORDER_CANCELLED'
  /** To those who plan shifts: a person declined a shift (`shift_id`, `staff_name`, `at` = its start). */
  | 'SHIFT_DECLINED'
  /** To those who plan shifts: a person asks someone to take their shift. */
  | 'SHIFT_SWAP_REQUESTED'
  /** To those who plan shifts: the person took their decline or swap request back. */
  | 'SHIFT_REQUEST_WITHDRAWN'
  /** To those who manage the team: someone scanned the shift QR and asks to join (`staff_name`, BACKEND_TASKS №15). */
  | 'STAFF_JOIN_REQUESTED'
  /** To the invited account: a venue invites them to its team; they accept or decline on /staff/join (BACKEND_TASKS №15). */
  | 'STAFF_INVITED'
  /** To those who manage the team: the invited person accepted (`staff_name`). */
  | 'STAFF_INVITE_ACCEPTED'
  /** To those who manage the team: the invited person declined (`staff_name`). */
  | 'STAFF_INVITE_DECLINED'
  /** To the person who scanned the shift QR: the owner accepted them to the team. */
  | 'STAFF_JOIN_APPROVED';

export type NotificationRef = {
  venueId?: string;
  reservationId?: string;
  orderId?: string;
  applicationId?: string;
  note?: string;
  /** The shift a SHIFT_* notification is about, and its person's name (BACKEND_TASKS №55). */
  shiftId?: string;
  staffName?: string;
  at?: Date | string | null;
};

const EMPTY = { ru: '', en: '', ro: '' };

/** The JSON of one notification, as models.Notification in Go. */
export function presentNotification(n: NotificationRow) {
  return {
    id: n.id,
    user_id: n.userId,
    kind: n.kind,
    ...(n.venueId ? { venue_id: n.venueId } : {}),
    // Go's omitempty keeps an empty struct: venue_name is always present.
    venue_name: n.venueName ?? EMPTY,
    ...(n.reservationId ? { reservation_id: n.reservationId } : {}),
    ...(n.orderId ? { order_id: n.orderId } : {}),
    ...(n.applicationId ? { application_id: n.applicationId } : {}),
    ...(n.note ? { note: n.note } : {}),
    ...(n.shiftId ? { shift_id: n.shiftId } : {}),
    ...(n.staffName ? { staff_name: n.staffName } : {}),
    ...(n.at ? { at: formatDbTime(n.at) } : {}),
    created_at: formatDbTime(n.createdAt),
    ...(n.readAt ? { read_at: formatDbTime(n.readAt) } : {}),
  };
}

export type NotificationJson = ReturnType<typeof presentNotification>;

/**
 * In-app notifications: stored per recipient, listed by GET /me/notifications and
 * pushed live to open SSE streams of this instance.
 */
@Injectable()
export class NotificationsService {
  private readonly live = new Subject<NotificationJson>();

  constructor(
    private readonly repo: NotificationsRepository,
    private readonly clock: Clock,
  ) {}

  /**
   * Stores one notification per distinct recipient. Inside a transaction pass `tx`,
   * then call the returned `publish` after commit so streams never show rolled-back rows.
   */
  async notify(kind: NotificationKind, recipients: string[], ref: NotificationRef, tx?: Db): Promise<() => void> {
    const now = this.clock.now().toISOString();
    const at = ref.at ? (typeof ref.at === 'string' ? ref.at : ref.at.toISOString()) : null;
    const rows = [...new Set(recipients.filter(Boolean))].map((userId) => ({
      id: randomUUID(),
      userId,
      kind,
      venueId: ref.venueId ?? '',
      reservationId: ref.reservationId ?? '',
      orderId: ref.orderId ?? '',
      applicationId: ref.applicationId ?? '',
      note: ref.note ?? '',
      shiftId: ref.shiftId ?? '',
      staffName: ref.staffName ?? '',
      at,
      createdAt: now,
      readAt: null,
    }));
    await this.repo.insert(rows, tx);
    const venueName = rows.length ? await this.repo.venueName(ref.venueId ?? '', tx) : null;
    return () => {
      for (const row of rows) this.live.next(presentNotification({ ...row, venueName }));
    };
  }

  /** notify() outside a transaction: stored and pushed at once. */
  async send(kind: NotificationKind, recipients: string[], ref: NotificationRef): Promise<void> {
    (await this.notify(kind, recipients, ref))();
  }

  venueStaffRecipients(venueId: string, tx?: Db): Promise<string[]> {
    return this.repo.venueStaffRecipients(venueId, tx);
  }

  async list(userId: string, unreadOnly: boolean, limit: number) {
    const n = limit > 0 && limit <= MAX_NOTIFICATIONS_PER_USER ? limit : 50;
    const [items, unread] = await Promise.all([this.repo.list(userId, unreadOnly, n), this.repo.unreadCount(userId)]);
    return { notifications: items.map(presentNotification), unread };
  }

  unreadCount(userId: string): Promise<number> {
    return this.repo.unreadCount(userId);
  }

  async markRead(userId: string, ids: string[]) {
    const marked = await this.repo.markRead(userId, ids, this.clock.now().toISOString());
    return { marked, unread: await this.repo.unreadCount(userId) };
  }

  /** New notifications of one user, as they are created on this instance. */
  stream(userId: string): Observable<NotificationJson> {
    return this.live.pipe(filter((n) => n.user_id === userId));
  }
}
