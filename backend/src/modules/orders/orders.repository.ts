import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, gt, gte, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import { menuItems, orderItems, orders, reservationTables, sessions, tables, venues } from '../../database/schema/index.js';

export type OrderRow = typeof orders.$inferSelect;
export type OrderItemRow = typeof orderItems.$inferSelect;
/** An order with its lines and what is needed to decorate it for reading. */
export type OrderRecord = OrderRow & {
  items: OrderItemRow[];
  venueName: { ru: string; en: string; ro: string } | null;
  /** Menu item ids of the lines that are deleted or on the stop list now. */
  unavailable: Set<string>;
};
export type Db = Pick<Database, 'select' | 'insert' | 'update' | 'delete' | 'execute'>;

/** Which orders of a venue the staff panel asks for (BACKEND_TASKS №52). */
export type StaffOrderFilter = { open: boolean; closed: boolean; dayStart?: Date; dayEnd?: Date; updatedSince?: Date };
/** Where an order is served: the table of its session, else the tables its booking holds (primary first). */
export type OrderTables = { tableId: string; numbers: number[] };

const OPEN = ['SUBMITTED', 'PREPARING', 'READY', 'SERVED'];
const CLOSED = ['PAID', 'CANCELLED'];

@Injectable()
export class OrdersRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** Orders matching `where`, with lines, venue names and line availability. */
  async load(where: ReturnType<typeof and>, db: Db = this.db): Promise<OrderRecord[]> {
    const rows = await db
      .select({ order: orders, venueName: venues.name })
      .from(orders)
      .leftJoin(venues, eq(venues.id, orders.venueId))
      .where(where)
      .orderBy(asc(orders.createdAt));
    if (!rows.length) return [];
    const ids = rows.map((r) => r.order.id);
    const lines = await db.select().from(orderItems).where(inArray(orderItems.orderId, ids)).orderBy(asc(orderItems.orderId), asc(orderItems.position));
    const menuIds = [...new Set(lines.map((l) => l.menuItemId))];
    const live = menuIds.length
      ? await db.select({ id: menuItems.id }).from(menuItems).where(and(inArray(menuItems.id, menuIds), eq(menuItems.stopped, false)))
      : [];
    const available = new Set(live.map((m) => m.id));
    return rows.map(({ order, venueName }) => {
      const items = lines.filter((l) => l.orderId === order.id);
      return { ...order, items, venueName, unavailable: new Set(items.map((i) => i.menuItemId).filter((id) => !available.has(id))) };
    });
  }

  async byId(id: string, db: Db = this.db): Promise<OrderRecord | undefined> {
    return (await this.load(eq(orders.id, id), db))[0];
  }

  /** Locks the order row for a status change (two waiters tapping at once). */
  async lock(db: Db, id: string): Promise<OrderRecord | undefined> {
    await db.select({ id: orders.id }).from(orders).where(eq(orders.id, id)).for('update');
    return this.byId(id, db);
  }

  /**
   * A venue's orders for the staff panel: open ones (preorders due by the end of `dayEnd`, when given)
   * and closed ones (on that venue day, when given); only those changed after `updatedSince`.
   */
  staffOrders(venueId: string, f: StaffOrderFilter): Promise<OrderRecord[]> {
    const open = f.open
      ? and(inArray(orders.status, OPEN), f.dayEnd ? or(eq(orders.preorder, false), isNull(orders.kitchenAt), lt(orders.kitchenAt, f.dayEnd.toISOString())) : undefined)
      : undefined;
    const closedAt = sql`coalesce(${orders.paidAt}, ${orders.cancelledAt}, ${orders.updatedAt})`;
    const closed = f.closed
      ? and(inArray(orders.status, CLOSED), f.dayStart ? gte(closedAt, f.dayStart.toISOString()) : undefined, f.dayEnd ? lt(closedAt, f.dayEnd.toISOString()) : undefined)
      : undefined;
    // Neither a day nor a status: every order, as the list always returned.
    const status = f.open && f.closed && !f.dayStart ? undefined : or(open, closed);
    return this.load(and(eq(orders.venueId, venueId), status, f.updatedSince ? gt(orders.updatedAt, f.updatedSince.toISOString()) : undefined));
  }

  /** Tables of orders: the session's table, else the booking's tables (for a preorder not seated yet). */
  async tablesOf(list: Array<Pick<OrderRow, 'id' | 'sessionId' | 'reservationId'>>, db: Db = this.db): Promise<Map<string, OrderTables>> {
    const sessionIds = [...new Set(list.map((o) => o.sessionId).filter(Boolean))];
    const bookingIds = [...new Set(list.map((o) => o.reservationId).filter(Boolean))];
    const seated = sessionIds.length
      ? await db.select({ id: sessions.id, tableId: sessions.tableId, number: tables.number }).from(sessions).leftJoin(tables, eq(tables.id, sessions.tableId)).where(inArray(sessions.id, sessionIds))
      : [];
    const held = bookingIds.length
      ? await db
          .select({ reservationId: reservationTables.reservationId, tableId: reservationTables.tableId, number: tables.number })
          .from(reservationTables)
          .innerJoin(tables, eq(tables.id, reservationTables.tableId))
          .where(inArray(reservationTables.reservationId, bookingIds))
          .orderBy(asc(reservationTables.reservationId), asc(reservationTables.position))
      : [];
    const out = new Map<string, OrderTables>();
    for (const o of list) {
      const s = o.sessionId ? seated.find((x) => x.id === o.sessionId) : undefined;
      if (s?.tableId) {
        out.set(o.id, { tableId: s.tableId, numbers: s.number ? [s.number] : [] });
        continue;
      }
      const mine = held.filter((h) => h.reservationId === o.reservationId);
      if (mine.length) out.set(o.id, { tableId: mine[0].tableId, numbers: mine.map((h) => h.number) });
    }
    return out;
  }

  /** The reservation's preorder that is not cancelled. */
  async activePreorder(reservationId: string, db: Db = this.db): Promise<OrderRecord | undefined> {
    return (await this.load(and(eq(orders.preorder, true), eq(orders.reservationId, reservationId), ne(orders.status, 'CANCELLED')), db))[0];
  }

  async activePreorders(reservationIds: string[], db: Db = this.db): Promise<OrderRecord[]> {
    if (!reservationIds.length) return [];
    return this.load(and(eq(orders.preorder, true), inArray(orders.reservationId, reservationIds), ne(orders.status, 'CANCELLED')), db);
  }

  /** The booking's preorder cancelled at that very moment (by the guest's cancellation, to undo it). */
  async cancelledWith(reservationId: string, at: string, db: Db = this.db): Promise<{ id: string; venueId: string } | undefined> {
    const [row] = await db
      .select({ id: orders.id, venueId: orders.venueId })
      .from(orders)
      .where(and(eq(orders.preorder, true), eq(orders.reservationId, reservationId), eq(orders.status, 'CANCELLED'), eq(orders.updatedAt, at)))
      .limit(1);
    return row;
  }

  async count(db: Db = this.db): Promise<number> {
    const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(orders);
    return row?.n ?? 0;
  }

  async insert(db: Db, order: typeof orders.$inferInsert, items: Array<Omit<typeof orderItems.$inferInsert, 'orderId' | 'position'>>): Promise<void> {
    await db.insert(orders).values(order);
    await this.insertItems(db, order.id, items);
  }

  async update(db: Db, id: string, patch: Partial<typeof orders.$inferInsert>): Promise<void> {
    await db.update(orders).set(patch).where(eq(orders.id, id));
  }

  async replaceItems(db: Db, orderId: string, items: Array<Omit<typeof orderItems.$inferInsert, 'orderId' | 'position'>>): Promise<void> {
    await db.delete(orderItems).where(eq(orderItems.orderId, orderId));
    await this.insertItems(db, orderId, items);
  }

  private async insertItems(db: Db, orderId: string, items: Array<Omit<typeof orderItems.$inferInsert, 'orderId' | 'position'>>) {
    if (items.length) await db.insert(orderItems).values(items.map((it, position) => ({ ...it, orderId, position })));
  }
}
