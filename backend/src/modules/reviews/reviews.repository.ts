import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import { reservations, users, venueReviews, venues } from '../../database/schema/index.js';

export type ReviewRow = typeof venueReviews.$inferSelect;
export type ReviewAuthor = { id: string; displayName: string };

@Injectable()
export class ReviewsRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async listPublished(venueId: string, opts: { lang?: string; limit: number; before?: string }) {
    const cond = [eq(venueReviews.venueId, venueId), eq(venueReviews.status, 'published')];
    if (opts.lang) cond.push(eq(venueReviews.lang, opts.lang));
    if (opts.before) cond.push(lt(venueReviews.createdAt, opts.before));
    const rows = await this.db
      .select({
        review: venueReviews,
        authorName: users.displayName,
      })
      .from(venueReviews)
      .leftJoin(users, eq(users.id, venueReviews.userId))
      .where(and(...cond))
      .orderBy(desc(venueReviews.createdAt), desc(venueReviews.id))
      .limit(opts.limit + 1);
    return rows;
  }

  async byReservation(reservationId: string): Promise<ReviewRow | undefined> {
    const [row] = await this.db.select().from(venueReviews).where(eq(venueReviews.reservationId, reservationId));
    return row;
  }

  /** Guest booking list: the review of each reservation, if any (one row per booking). */
  async byReservationIds(ids: string[]): Promise<ReviewRow[]> {
    if (!ids.length) return [];
    return this.db.select().from(venueReviews).where(inArray(venueReviews.reservationId, ids));
  }

  async insert(row: typeof venueReviews.$inferInsert): Promise<ReviewRow> {
    const [created] = await this.db.insert(venueReviews).values(row).returning();
    return created;
  }

  async setStatus(id: string, status: 'published' | 'hidden'): Promise<ReviewRow | undefined> {
    const [row] = await this.db.update(venueReviews).set({ status }).where(eq(venueReviews.id, id)).returning();
    return row;
  }

  /** Recalculate venues.rating / review_count from published Seatiko reviews (BACKEND_TASKS №61). */
  async recalculateVenueRating(venueId: string): Promise<void> {
    const [agg] = await this.db
      .select({
        avg: sql<number>`coalesce(avg(${venueReviews.rating})::float, 0)`,
        n: sql<number>`count(*)::int`,
      })
      .from(venueReviews)
      .where(and(eq(venueReviews.venueId, venueId), eq(venueReviews.status, 'published')));
    const rating = agg?.n ? Math.round(Number(agg.avg) * 10) / 10 : 0;
    await this.db.update(venues).set({ rating, reviewCount: agg?.n ?? 0 }).where(eq(venues.id, venueId));
  }

  /** A visit the guest may review: CHECKED_IN or COMPLETED at this venue, owned by the user. */
  async eligibleReservation(userId: string, venueId: string, reservationId: string) {
    const [row] = await this.db
      .select()
      .from(reservations)
      .where(
        and(
          eq(reservations.id, reservationId),
          eq(reservations.userId, userId),
          eq(reservations.venueId, venueId),
          sql`${reservations.status} in ('CHECKED_IN', 'COMPLETED')`,
        ),
      );
    return row;
  }
}
