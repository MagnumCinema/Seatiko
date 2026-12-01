import { bookingLabel, changesOf } from './venue-activity.js';

describe('venue journal helpers', () => {
  it('lists only the fields that changed, missing new values left out', () => {
    expect(changesOf({ price: 45, name: 'Плачинта', stopped: false }, { price: 50, name: 'Плачинта', stopped: undefined })).toEqual([{ field: 'price', before: 45, after: 50 }]);
    expect(changesOf({ tables: ['a'] }, { tables: ['a', 'b'] })).toEqual([{ field: 'tables', before: ['a'], after: ['a', 'b'] }]);
    expect(changesOf({ hold: null }, { hold: 0 })).toEqual([{ field: 'hold', before: null, after: 0 }]);
  });

  it('labels a booking with its local time, party and tables', () => {
    // 17:00Z is 19:00 in Chisinau in winter.
    expect(bookingLabel('2026-11-30T17:00:00Z', 4, [5])).toBe('30.11 19:00 · 4 · №5');
    expect(bookingLabel(new Date('2026-11-30T17:00:00Z'), 10, [5, 6])).toBe('30.11 19:00 · 10 · №5+6');
  });
});
