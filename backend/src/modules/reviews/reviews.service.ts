import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors/domain-error.js';
import { formatDbTime } from '../../core/time/time.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { ReviewsRepository } from './reviews.repository.js';

const LANGS = new Set(['ru', 'en', 'ro']);
const MAX_TEXT = 2000;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

function cleanText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E]/g, '')
    .trim();
}

@Injectable()
export class ReviewsService {
  constructor(
    private readonly repo: ReviewsRepository,
    private readonly catalog: CatalogService,
  ) {}

  /** Published reviews, newest first; cursor is the previous page's last published_at. */
  async list(venueId: string, q: { lang?: string; limit?: string; cursor?: string }) {
    await this.catalog.getVenueRecord(venueId);
    const lang = q.lang?.trim().toLowerCase();
    if (lang && !LANGS.has(lang)) throw badRequest('invalid_lang');
    const limit = Math.min(MAX_LIMIT, Math.max(1, Number(q.limit) || DEFAULT_LIMIT));
    const rows = await this.repo.listPublished(venueId, { lang, limit, before: q.cursor || undefined });
    const page = rows.slice(0, limit);
    const next = rows.length > limit ? formatDbTime(page.at(-1)!.review.createdAt) : undefined;
    return {
      reviews: page.map(({ review, authorName }) => ({
        id: review.id,
        venue_id: review.venueId,
        author: authorName || 'Guest',
        rating: review.rating,
        text: review.text,
        lang: review.lang,
        published_at: formatDbTime(review.createdAt),
        verified_visit: true,
        source: 'seatiko' as const,
      })),
      ...(next ? { next_cursor: next } : {}),
    };
  }

  async create(
    userId: string,
    venueId: string,
    body: { reservation_id: string; rating: number; text?: string; lang: string },
  ) {
    await this.catalog.getVenueRecord(venueId);
    const lang = body.lang.trim().toLowerCase();
    if (!LANGS.has(lang)) throw badRequest('invalid_lang');
    if (!Number.isInteger(body.rating) || body.rating < 1 || body.rating > 5) throw badRequest('invalid_rating');
    const text = cleanText(body.text ?? '');
    if (text.length > MAX_TEXT) throw badRequest('text_too_long');

    const visit = await this.repo.eligibleReservation(userId, venueId, body.reservation_id);
    if (!visit) throw forbidden('visit_required');
    if (await this.repo.byReservation(body.reservation_id)) throw conflict('review_exists');

    const row = await this.repo.insert({
      id: randomUUID(),
      venueId,
      userId,
      reservationId: body.reservation_id,
      rating: body.rating,
      text,
      lang,
      status: 'published',
      createdAt: new Date().toISOString(),
    });
    await this.repo.recalculateVenueRating(venueId);
    return {
      review: {
        id: row.id,
        venue_id: row.venueId,
        rating: row.rating,
        text: row.text,
        lang: row.lang,
        published_at: formatDbTime(row.createdAt),
        verified_visit: true,
        source: 'seatiko' as const,
      },
    };
  }

  /** Admin / moderation hide — keeps the row and recalculates the venue rating. */
  async hide(reviewId: string) {
    const row = await this.repo.setStatus(reviewId, 'hidden');
    if (!row) throw notFound('review_not_found');
    await this.repo.recalculateVenueRating(row.venueId);
    return { review: { id: row.id, status: row.status } };
  }

  /** Own reviews keyed by reservation id for GET /reservations (account history). */
  async forReservations(ids: string[]) {
    const rows = await this.repo.byReservationIds(ids);
    return new Map(
      rows.map((row) => [
        row.reservationId,
        {
          id: row.id,
          venue_id: row.venueId,
          rating: row.rating,
          text: row.text,
          lang: row.lang,
          published_at: formatDbTime(row.createdAt),
          verified_visit: true as const,
          source: 'seatiko' as const,
        },
      ]),
    );
  }
}
