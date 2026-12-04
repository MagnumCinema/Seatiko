import { DomainError } from '../../core/errors/domain-error.js';
import type { CatalogService } from '../catalog/catalog.service.js';
import type { ReviewRow, ReviewsRepository } from './reviews.repository.js';
import { ReviewsService } from './reviews.service.js';

const code = async (p: Promise<unknown>) => p.then(() => 'ok', (e: DomainError) => e.code);

function row(over: Partial<ReviewRow> = {}): ReviewRow {
  return {
    id: 'rev-1',
    venueId: 'venue-1',
    userId: 'user-1',
    reservationId: 'res-1',
    rating: 5,
    text: 'Great',
    lang: 'ru',
    status: 'published',
    createdAt: '2026-12-01T12:00:00.000Z',
    ...over,
  };
}

function setup(opts: { visit?: boolean; existing?: ReviewRow; published?: ReviewRow[] } = {}) {
  const published = [...(opts.published ?? [])];
  const repo = {
    listPublished: async () => published.map((review) => ({ review, authorName: 'Guest' })),
    byReservation: async (id: string) => (opts.existing?.reservationId === id ? opts.existing : undefined),
    byReservationIds: async (ids: string[]) => published.filter((r) => ids.includes(r.reservationId)),
    insert: async (input: ReviewRow) => {
      published.push(input);
      return input;
    },
    setStatus: async (id: string, status: 'published' | 'hidden') => {
      const hit = published.find((r) => r.id === id);
      if (!hit) return undefined;
      hit.status = status;
      return hit;
    },
    recalculateVenueRating: vi.fn(async () => {}),
    eligibleReservation: async () => (opts.visit === false ? undefined : { id: 'res-1' }),
  } as unknown as ReviewsRepository;
  const catalog = { getVenueRecord: async () => ({ id: 'venue-1' }) } as unknown as CatalogService;
  return { service: new ReviewsService(repo, catalog), repo };
}

describe('ReviewsService', () => {
  it('lists published reviews with ISO dates and a next cursor', async () => {
    const a = row({ id: 'a', createdAt: '2026-12-02T10:00:00.000Z' });
    const b = row({ id: 'b', createdAt: '2026-12-01T10:00:00.000Z' });
    const { service } = setup({ published: [a, b] });
    const page = await service.list('venue-1', { limit: '1' });
    expect(page.reviews).toHaveLength(1);
    expect(page.reviews[0]).toMatchObject({
      id: 'a',
      rating: 5,
      lang: 'ru',
      verified_visit: true,
      source: 'seatiko',
      published_at: expect.any(String),
    });
    expect(page.next_cursor).toEqual(expect.any(String));
  });

  it('rejects a bad lang on list and create', async () => {
    const { service } = setup();
    expect(await code(service.list('venue-1', { lang: 'de' }))).toBe('invalid_lang');
    expect(await code(service.create('user-1', 'venue-1', { reservation_id: 'res-1', rating: 4, lang: 'de' }))).toBe(
      'invalid_lang',
    );
  });

  it('creates a review for a visited booking and refuses a second one', async () => {
    const { service, repo } = setup({ visit: true });
    const created = await service.create('user-1', 'venue-1', {
      reservation_id: 'res-1',
      rating: 4,
      text: '  Nice place\t',
      lang: 'en',
    });
    expect(created.review).toMatchObject({ rating: 4, text: 'Nice place', lang: 'en', verified_visit: true, source: 'seatiko' });
    expect(repo.recalculateVenueRating).toHaveBeenCalledWith('venue-1');

    const again = setup({ visit: true, existing: row() });
    expect(
      await code(again.service.create('user-1', 'venue-1', { reservation_id: 'res-1', rating: 3, lang: 'ru' })),
    ).toBe('review_exists');
  });

  it('requires a CHECKED_IN/COMPLETED visit and a 1–5 rating', async () => {
    const { service } = setup({ visit: false });
    expect(await code(service.create('user-1', 'venue-1', { reservation_id: 'res-1', rating: 5, lang: 'ru' }))).toBe(
      'visit_required',
    );
    const ok = setup({ visit: true });
    expect(await code(ok.service.create('user-1', 'venue-1', { reservation_id: 'res-1', rating: 0, lang: 'ru' }))).toBe(
      'invalid_rating',
    );
    expect(await code(ok.service.create('user-1', 'venue-1', { reservation_id: 'res-1', rating: 6, lang: 'ru' }))).toBe(
      'invalid_rating',
    );
  });

  it('maps own reviews by reservation id for the bookings list', async () => {
    const { service } = setup({ published: [row({ reservationId: 'res-1' }), row({ id: 'rev-2', reservationId: 'res-2' })] });
    const map = await service.forReservations(['res-1', 'res-9']);
    expect([...map.keys()]).toEqual(['res-1']);
    expect(map.get('res-1')).toMatchObject({ id: 'rev-1', rating: 5, source: 'seatiko' });
  });
});
