import { decodeReservationCursor, encodeReservationCursor, guestPhone, parseReservationQuery, PHONE_VISIBLE_DAYS } from './reservation-list.js';

describe('cabinet booking list (№23, №29)', () => {
  const visitEnd = Date.parse('2026-11-30T20:00:00Z');
  const day = 86_400_000;

  it('shows the guest phone until PHONE_VISIBLE_DAYS after the visit, never for a deleted account', () => {
    const guest = { phone: ' +37369000001 ', deletedAt: null };
    expect(guestPhone(guest, visitEnd, visitEnd - day)).toBe('+37369000001');
    expect(guestPhone(guest, visitEnd, visitEnd + (PHONE_VISIBLE_DAYS - 1) * day)).toBe('+37369000001');
    expect(guestPhone(guest, visitEnd, visitEnd + (PHONE_VISIBLE_DAYS + 1) * day)).toBe('');
    expect(guestPhone({ phone: '+37369000001', deletedAt: '2026-11-01T00:00:00Z' }, visitEnd, visitEnd)).toBe('');
    expect(guestPhone({ phone: '  ', deletedAt: null }, visitEnd, visitEnd)).toBe('');
    expect(guestPhone(null, visitEnd, visitEnd)).toBe('');
  });

  it('round-trips the cursor and rejects junk', () => {
    const raw = encodeReservationCursor('2026-12-01T17:00:00Z', 'res-1');
    expect(decodeReservationCursor(raw)).toEqual({ at: '2026-12-01T17:00:00Z', id: 'res-1' });
    expect(() => decodeReservationCursor('nope')).toThrow();
  });

  it('reads filters as venue days and checks them', () => {
    const q = parseReservationQuery({ venue_id: 'v1', from: '2026-12-01', to: '2026-12-01', status: 'confirmed, no_show', limit: '50' });
    expect(q.venueId).toBe('v1');
    // Chișinău is UTC+2 in December: the day runs 22:00 → 22:00 UTC.
    expect(q.from?.toISOString()).toBe('2026-11-30T22:00:00.000Z');
    expect(q.to?.toISOString()).toBe('2026-12-01T22:00:00.000Z');
    expect(q.statuses).toEqual(['CONFIRMED', 'NO_SHOW']);
    expect(q.limit).toBe(50);
    expect(parseReservationQuery({}).limit).toBeUndefined();
    expect(() => parseReservationQuery({ limit: '0' })).toThrow();
    expect(() => parseReservationQuery({ limit: '501' })).toThrow();
    expect(() => parseReservationQuery({ status: 'LOST' })).toThrow();
    expect(() => parseReservationQuery({ from: '01.12.2026' })).toThrow();
    expect(() => parseReservationQuery({ from: '2026-12-02', to: '2026-12-01' })).toThrow();
    expect(() => parseReservationQuery({ updated_since: 'yesterday' })).toThrow();
  });
});
