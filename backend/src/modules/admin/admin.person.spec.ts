import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DomainError } from '../../core/errors/domain-error.js';
import { AdminService } from './admin.service.js';

const NOW = new Date('2026-12-04T12:00:00Z');
const EMPTY = { ru: '', en: '', ro: '' };
const name = { ru: 'Тест', en: 'Test', ro: 'Test' };

const user = {
  id: 'u1',
  email: 'guest@example.md',
  phone: '',
  firstName: 'Ada',
  lastName: 'Guest',
  displayName: 'Ada Guest',
  role: 'guest',
  locale: 'ru',
  emailVerifiedAt: '2026-12-01 10:00:00+00',
  blockedAt: null,
  deletedAt: null,
  createdAt: '2026-11-01 10:00:00+00',
  updatedAt: '2026-11-01 10:00:00+00',
};

describe('AdminService.person (№80)', () => {
  const reports = {
    person: vi.fn(),
    personVenues: vi.fn(),
    personReservations: vi.fn(),
    personOrderIds: vi.fn(),
  };
  const orderRecords = { load: vi.fn() };
  let service: AdminService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new AdminService(
      reports as never,
      orderRecords as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { now: () => NOW } as never,
      {} as never,
      {} as never,
    );
  });

  it('404 when the account is missing', async () => {
    reports.person.mockResolvedValue(null);
    await expect(service.person('missing')).rejects.toMatchObject({ code: 'user_not_found', status: 404 } satisfies Partial<DomainError>);
  });

  it('returns profile, owner/staff venues, bookings and orders', async () => {
    reports.person.mockResolvedValue(user);
    reports.personVenues.mockResolvedValue({
      owned: [{ applicationId: 'app-1', venueId: 'venue-1', name, status: 'PUBLISHED', updatedAt: '2026-12-01' }],
      staff: [
        { venueId: 'venue-1', role: 'co_owner', status: 'ACTIVE', roleName: '', venueName: name, createdAt: '2026-12-01' },
        { venueId: 'venue-2', role: 'waiter', status: 'ACTIVE', roleName: 'Официант зала', venueName: name, createdAt: '2026-12-02' },
      ],
    });
    reports.personReservations.mockResolvedValue([
      {
        r: {
          id: 'r1',
          venueId: 'venue-1',
          tableId: 't1',
          guests: 2,
          reservedFor: '2026-12-05 15:00:00+00',
          status: 'CONFIRMED',
          cancelledBy: null,
          createdAt: '2026-12-04 10:00:00+00',
        },
        venueName: name,
        tableNumber: 3,
      },
    ]);
    reports.personOrderIds.mockResolvedValue(['o1']);
    orderRecords.load.mockResolvedValue([
      {
        id: 'o1',
        venueId: 'venue-1',
        venueName: name,
        status: 'PAID',
        total: 250,
        items: [{ qty: 2 }, { qty: 1 }],
        createdAt: '2026-12-03 18:00:00+00',
      },
    ]);

    const card = await service.person('u1');
    expect(card.person).toMatchObject({ id: 'u1', email: 'guest@example.md', role: 'guest', blocked: false, email_verified: true });
    expect(card.venues).toEqual([
      {
        application_id: 'app-1',
        venue_id: 'venue-1',
        name,
        relation: 'owner',
        role: 'owner',
        role_title: 'Владелец',
        status: 'PUBLISHED',
      },
      {
        venue_id: 'venue-2',
        name,
        relation: 'staff',
        role: 'waiter',
        role_title: 'Официант зала',
        status: 'ACTIVE',
      },
    ]);
    expect(card.reservations).toEqual([
      expect.objectContaining({ id: 'r1', venue_id: 'venue-1', table_number: 3, guests: 2, status: 'CONFIRMED' }),
    ]);
    expect(card.orders).toEqual([
      expect.objectContaining({ id: 'o1', paid: true, total: 250, items_count: 3, venue_name: name }),
    ]);
    expect(card.venues.every((v) => v.name !== EMPTY)).toBe(true);
  });
});
