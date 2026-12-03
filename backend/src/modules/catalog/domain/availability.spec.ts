import { parseOpeningHours, searchAvailability, tableBusyAt, type AvailabilityTable, type AvailabilityVenue } from './availability.js';

const venue = (id: string, over: Partial<AvailabilityVenue> = {}): AvailabilityVenue => ({
  id, rating: 4.5, hoursText: 'Пн–Вс 10:00–22:00', visitDurationMin: 0, maxVisitDurationMin: 0, bookingIntervalMin: 0, holdMinutes: 0, ...over,
});
const table = (id: string, venueId: string, seats: number, over: Partial<AvailabilityTable> = {}): AvailabilityTable => ({
  id, venueId, number: Number(id.replace(/\D/g, '')), seats, status: 'FREE', occupiedSince: null, reservedFor: null, ...over,
});
// 2026-11-25 is EET (UTC+2): 10:00 local = 08:00Z.
const now = new Date('2026-11-25T06:00:00Z');

describe('parseOpeningHours', () => {
  it('reads ranges, past midnight and falls back', () => {
    expect(parseOpeningHours('Пн–Вс 10:00–22:00')).toEqual({ openMin: 600, closeMin: 1320 });
    expect(parseOpeningHours('Mon–Sun 12:00–01:00')).toEqual({ openMin: 720, closeMin: 1500 });
    expect(parseOpeningHours('')).toEqual({ openMin: 600, closeMin: 1380 });
  });
});

describe('searchAvailability', () => {
  it('gives the first free starts and the smallest fitting table', () => {
    const [r] = searchAvailability([venue('v1')], [table('t4', 'v1', 4), table('t2', 'v1', 2)], [], { day: now, guests: 2, durationMin: 0, windowMin: 0, limit: 2, now });
    expect(r).toMatchObject({
      venue_id: 'v1', duration_min: 90, fits: true, exact: false,
      day_hours: { open_min: 600, close_min: 1320 },
      slots: [
        { starts_at: '2026-11-25T08:00:00Z', table_id: 't2', table_number: 2 },
        { starts_at: '2026-11-25T08:30:00Z', table_id: 't2', table_number: 2 },
      ],
    });
  });

  it('skips booked windows and marks the exact match', () => {
    const blocks = [{ tableId: 't2', from: new Date('2026-11-25T15:00:00Z'), until: new Date('2026-11-25T16:30:00Z') }];
    const target = new Date('2026-11-25T15:00:00Z');
    const [r] = searchAvailability([venue('v1')], [table('t2', 'v1', 2), table('t4', 'v1', 4)], blocks, { day: target, target, guests: 2, durationMin: 0, windowMin: 30, limit: 4, now });
    expect(r.exact).toBe(true);
    expect(r.slots.find((s) => s.starts_at === '2026-11-25T15:00:00Z')?.table_id).toBe('t4');
  });

  it('ranks venues with slots first and says when nothing fits', () => {
    const out = searchAvailability([venue('small'), venue('big', { rating: 3 })], [table('t1', 'small', 2), table('t8', 'big', 8)], [], { day: now, guests: 6, durationMin: 0, windowMin: 0, limit: 1, now });
    expect(out.map((r) => [r.venue_id, r.fits, r.slots.length, r.unavailable_reason])).toEqual([
      ['big', true, 1, undefined],
      // Party (6) exceeds the floor's seats (2) → banquet path, not "no fitting table".
      ['small', false, 0, 'too_many_guests'],
    ]);
  });

  it('marks a closed day as unavailable_reason closed', () => {
    const [r] = searchAvailability([venue('v1', { hoursText: 'Пн выходной, Вт–Вс 10:00–22:00' })], [table('t2', 'v1', 2)], [], { day: now, guests: 2, durationMin: 0, windowMin: 0, limit: 1, now });
    // 2026-11-25 is Wednesday → open; Monday would be closed.
    const monday = new Date('2026-11-23T10:00:00Z');
    const [closed] = searchAvailability([venue('v1', { hoursText: 'Пн выходной, Вт–Вс 10:00–22:00' })], [table('t2', 'v1', 2)], [], { day: monday, guests: 2, durationMin: 0, windowMin: 0, limit: 1, now: monday });
    expect(closed.unavailable_reason).toBe('closed');
    expect(closed.slots).toEqual([]);
    expect(r.fits).toBe(true);
  });

  it('offers later_today when nothing is near the wanted time', () => {
    const target = new Date('2026-11-25T23:00:00Z'); // 01:00 local, closed
    const [r] = searchAvailability([venue('v1')], [table('t2', 'v1', 2)], [], { day: now, target, guests: 2, durationMin: 0, windowMin: 30, limit: 1, now });
    expect(r.slots).toEqual([]);
    expect(r.later_today?.[0].starts_at).toBe('2026-11-25T08:00:00Z');
  });
});

describe('venue settings (BACKEND_TASKS №39, №40)', () => {
  it('a party larger than the venue seats online is pointed to a banquet', () => {
    const [r] = searchAvailability([venue('v1', { maxPartySize: 6 })], [table('t8', 'v1', 8)], [], { day: now, guests: 7, durationMin: 0, windowMin: 0, limit: 2, now });
    expect(r).toMatchObject({ fits: false, too_many_guests: true, slots: [], unavailable_reason: 'too_many_guests' });
  });

  it('the turnover buffer keeps the table after the previous booking', () => {
    // A booking 10:00–11:30 local; with a 30 min buffer the next start is 12:00, not 11:30.
    const blocks = [{ tableId: 't2', from: new Date('2026-11-25T08:00:00Z'), until: new Date('2026-11-25T10:00:00Z') }];
    const [r] = searchAvailability([venue('v1', { turnoverBufferMin: 30 })], [table('t2', 'v1', 2)], blocks, { day: now, guests: 2, durationMin: 0, windowMin: 0, limit: 1, now });
    expect(r.slots[0].starts_at).toBe('2026-11-25T10:00:00Z');
    // Before 10:00 local the 90 min booking plus 30 min buffer would run into it.
    const before = searchAvailability([venue('v1', { turnoverBufferMin: 30, hoursText: 'Пн–Вс 07:00–22:00' })], [table('t2', 'v1', 2)], blocks, { day: now, guests: 2, durationMin: 0, windowMin: 0, limit: 3, now })[0];
    expect(before.slots.map((x) => x.starts_at)).not.toContain('2026-11-25T06:30:00Z');
  });

  it('notice and horizon are per venue', () => {
    const later = searchAvailability([venue('v1', { minNoticeMin: 180 })], [table('t2', 'v1', 2)], [], { day: now, guests: 2, durationMin: 0, windowMin: 0, limit: 1, now })[0];
    expect(later.slots[0].starts_at).toBe('2026-11-25T09:00:00Z'); // 06:00Z + 3 h
    const day3 = new Date('2026-11-28T10:00:00Z');
    expect(searchAvailability([venue('v1', { bookingHorizonDays: 3 })], [table('t2', 'v1', 2)], [], { day: day3, guests: 2, durationMin: 0, windowMin: 0, limit: 1, now })[0].slots).toEqual([]);
  });
});

describe('tableBusyAt', () => {
  it('treats an occupied table as busy for the rest of the visit', () => {
    const t = table('t1', 'v', 2, { status: 'OCCUPIED', occupiedSince: new Date('2026-11-25T05:30:00Z') });
    expect(tableBusyAt(t, [], new Date('2026-11-25T06:30:00Z'), 90 * 60_000, now, 90 * 60_000)).toBe(true);
    expect(tableBusyAt(t, [], new Date('2026-11-25T07:00:00Z'), 90 * 60_000, now, 90 * 60_000)).toBe(false);
  });
});
