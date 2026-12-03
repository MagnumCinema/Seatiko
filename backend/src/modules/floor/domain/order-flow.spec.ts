import { venueLocalTime } from '../../../core/time/time.js';
import { orderTransition, parseFloorQuery, stageTimes } from './order-flow.js';

const dayStart = (y: number, m: number, d: number) => venueLocalTime(y, m, d, 0);

describe('order flow (BACKEND_TASKS №52)', () => {
  it('moves forward only, skipping steps is allowed', () => {
    expect(orderTransition('SUBMITTED', 'PREPARING')).toBe('ok');
    expect(orderTransition('PREPARING', 'READY')).toBe('ok');
    expect(orderTransition('READY', 'SERVED')).toBe('ok');
    expect(orderTransition('SERVED', 'PAID')).toBe('ok');
    expect(orderTransition('SUBMITTED', 'SERVED')).toBe('ok');
    expect(orderTransition('READY', 'SUBMITTED')).toBe('invalid');
    expect(orderTransition('PAID', 'SERVED')).toBe('invalid');
    expect(orderTransition('DRAFT', 'PREPARING')).toBe('invalid');
    expect(orderTransition('CANCELLED', 'PREPARING')).toBe('invalid');
    expect(orderTransition('READY', 'READY')).toBe('same');
  });

  it('cancels only before the order reaches the table', () => {
    expect(orderTransition('SUBMITTED', 'CANCELLED')).toBe('ok');
    expect(orderTransition('READY', 'CANCELLED')).toBe('ok');
    expect(orderTransition('SERVED', 'CANCELLED')).toBe('invalid');
    expect(orderTransition('PAID', 'CANCELLED')).toBe('invalid');
  });

  it('stamps each stage once; paying an unserved order serves it', () => {
    const none = { preparingAt: null, readyAt: null, servedAt: null, cancelledAt: null };
    expect(stageTimes(none, 'PREPARING', 't1')).toEqual({ preparingAt: 't1' });
    expect(stageTimes({ ...none, preparingAt: 't0' }, 'PREPARING', 't1')).toEqual({});
    expect(stageTimes(none, 'PAID', 't2')).toEqual({ servedAt: 't2' });
    expect(stageTimes({ ...none, servedAt: 't1' }, 'PAID', 't2')).toEqual({});
    expect(stageTimes(none, 'CANCELLED', 't3')).toEqual({ cancelledAt: 't3' });
  });

  it('reads the list query', () => {
    expect(parseFloorQuery({}, dayStart)).toEqual({ open: true, closed: true });
    expect(parseFloorQuery({ status: 'open' }, dayStart)).toEqual({ open: true, closed: false });
    expect(parseFloorQuery({ status: 'done' }, dayStart)).toEqual({ open: false, closed: true });
    const day = parseFloorQuery({ day: '2026-12-03' }, dayStart);
    expect(day).toMatchObject({ open: true, closed: true });
    expect(day.dayStart?.toISOString()).toBe('2026-12-02T22:00:00.000Z');
    expect(day.dayEnd?.toISOString()).toBe('2026-12-03T22:00:00.000Z');
    expect(parseFloorQuery({ status: 'all', day: '2026-12-03' }, dayStart)).toMatchObject({ open: true, closed: true, dayStart: day.dayStart });
    expect(() => parseFloorQuery({ status: 'later' }, dayStart)).toThrow('invalid_status');
    expect(() => parseFloorQuery({ day: '03.12.2026' }, dayStart)).toThrow('invalid_date');
    expect(() => parseFloorQuery({ updated_since: 'yesterday' }, dayStart)).toThrow('invalid_date');
  });
});
