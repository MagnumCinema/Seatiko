import { bookingDuration, bookingSource, bookingWindow, cleanNotes, maxLateArrivalMinutes, mergePreorderLines, needsConfirmation, noShowAt, pendingReasonFor, preorderKitchenAt, staffTookBooking } from './rules.js';
import { frequentNoShowEffect, noShowLimit, noShowLimitAction } from '../../catalog/domain/booking-rules.js';

const venue = { visitDurationMin: 0, maxVisitDurationMin: 0, bookingIntervalMin: 0, holdMinutes: 15, maxLateArrivalMin: null, preorderLeadMin: null };

describe('booking rules', () => {
  it('uses the venue default length and refuses lengths out of range', () => {
    expect(bookingDuration(venue, 0)).toBe(90);
    expect(bookingDuration(venue, 120)).toBe(120);
    expect(bookingDuration(venue, 20)).toBeUndefined();
    expect(bookingDuration(venue, 240)).toBeUndefined();
  });

  it('late arrival limit is never below the hold', () => {
    expect(maxLateArrivalMinutes(venue)).toBe(30);
    expect(maxLateArrivalMinutes({ ...venue, holdMinutes: 45 })).toBe(45);
    // 0 is a real zero: "I'm coming" waits no longer than the hold.
    expect(maxLateArrivalMinutes({ ...venue, maxLateArrivalMin: 0 })).toBe(15);
    expect(maxLateArrivalMinutes({ ...venue, maxLateArrivalMin: 0, holdMinutes: 0 })).toBe(0);
  });

  it('a late arrival extends the window', () => {
    const at = new Date('2026-11-26T16:00:00Z');
    expect(bookingWindow(at, null, 90)).toEqual({ from: at, until: new Date('2026-11-26T17:30:00Z') });
    expect(bookingWindow(at, new Date('2026-11-26T16:20:00Z'), 90).until).toEqual(new Date('2026-11-26T17:50:00Z'));
    // The turnover buffer keeps the table after the guests leave (№40).
    expect(bookingWindow(at, null, 90, 15).until).toEqual(new Date('2026-11-26T17:45:00Z'));
  });

  it('normalises the source', () => {
    expect(bookingSource('android')).toBe('ANDROID');
    expect(bookingSource('telegram')).toBe('WEB');
  });
});

describe('preorder rules', () => {
  it('kitchen starts 30 minutes before by default', () => {
    expect(preorderKitchenAt(new Date('2026-11-26T16:00:00Z'), venue)).toEqual(new Date('2026-11-26T15:30:00Z'));
  });

  it('lead 0 sends the preorder to the kitchen at the booking time', () => {
    expect(preorderKitchenAt(new Date('2026-11-26T16:00:00Z'), { preorderLeadMin: 0 })).toEqual(new Date('2026-11-26T16:00:00Z'));
  });

  it('merges repeated dishes and validates quantities', () => {
    expect(mergePreorderLines([{ menu_item_id: 'm1', qty: 2 }, { menu_item_id: 'm2', qty: 1 }, { menu_item_id: 'm1', qty: 1 }])).toEqual([{ id: 'm1', qty: 3 }, { id: 'm2', qty: 1 }]);
    expect(mergePreorderLines([])).toBeUndefined();
    expect(mergePreorderLines([{ menu_item_id: 'm1', qty: 0 }])).toBeUndefined();
    expect(mergePreorderLines([{ menu_item_id: 'm1', qty: 15 }, { menu_item_id: 'm1', qty: 15 }])).toEqual([{ id: 'm1', qty: 20 }]);
  });
});

describe('booking comment', () => {
  it('keeps line breaks, trims, turns tabs into spaces', () => {
    expect(cleanNotes('  у окна\r\nдень рождения\t🎂  ')).toBe('у окна\nдень рождения 🎂');
  });

  it('drops control and invisible formatting characters (bidi overrides, zero-width)', () => {
    expect(cleanNotes('a\u0000b\u0007c\u001bd\u007fe')).toBe('abcde');
    expect(cleanNotes('pay \u202Eredro\u202C now\u200B')).toBe('pay redro now');
  });
});


describe('no-show time', () => {
  const at = new Date('2026-11-30T17:00:00Z');
  const rules = { visitDurationMin: 0, maxVisitDurationMin: 0, bookingIntervalMin: 0, holdMinutes: 15, maxLateArrivalMin: 30, preorderLeadMin: null };

  it('waits hold_minutes after the booking time', () => {
    expect(noShowAt(at, null, rules)).toEqual(new Date('2026-11-30T17:15:00Z'));
    expect(noShowAt(at, null, { ...rules, holdMinutes: 0 })).toEqual(at);
  });

  it('waits for an announced late arrival, but no longer than the late limit', () => {
    expect(noShowAt(at, new Date('2026-11-30T17:25:00Z'), rules)).toEqual(new Date('2026-11-30T17:25:00Z'));
    expect(noShowAt(at, new Date('2026-11-30T18:00:00Z'), rules)).toEqual(new Date('2026-11-30T17:30:00Z'));
    // An announced arrival before the hold ends never shortens the hold.
    expect(noShowAt(at, new Date('2026-11-30T17:05:00Z'), rules)).toEqual(new Date('2026-11-30T17:15:00Z'));
  });
});

describe('manual confirmation', () => {
  it('off by default; from the threshold on a booking waits for the venue', () => {
    expect(needsConfirmation({ confirmMinGuests: null }, 20)).toBe(false);
    expect(needsConfirmation({ confirmMinGuests: 8 }, 7)).toBe(false);
    expect(needsConfirmation({ confirmMinGuests: 8 }, 8)).toBe(true);
    expect(needsConfirmation({ confirmMinGuests: 1 }, 2)).toBe(true);
  });
});

describe('frequent no-show policy (№41)', () => {
  it('defaults: after 3 no-shows bookings need confirmation; off disables; below 1 uses the default', () => {
    expect(noShowLimit({})).toBe(3);
    expect(noShowLimit({ noShowLimit: null })).toBe(3);
    expect(noShowLimit({ noShowLimit: 0 })).toBe(3);
    expect(noShowLimit({ noShowLimit: 1 })).toBe(1);
    expect(noShowLimitAction({})).toBe('confirm');
    expect(noShowLimitAction({ noShowLimitAction: null })).toBe('confirm');
    expect(frequentNoShowEffect({}, 2)).toBe('none');
    expect(frequentNoShowEffect({}, 3)).toBe('confirm');
    expect(frequentNoShowEffect({ noShowLimit: 1, noShowLimitAction: 'block' }, 1)).toBe('block');
    expect(frequentNoShowEffect({ noShowLimit: 1, noShowLimitAction: 'confirm' }, 1)).toBe('confirm');
    expect(frequentNoShowEffect({ noShowLimitAction: 'off' }, 10)).toBe('none');
    expect(frequentNoShowEffect({ noShowLimit: 2, noShowLimitAction: 'block' }, 2)).toBe('block');
  });

  it('pending reason prefers frequent no-shows over a large party', () => {
    expect(pendingReasonFor({ largeParty: true, frequentNoShows: true })).toBe('frequent_no_shows');
    expect(pendingReasonFor({ largeParty: true, frequentNoShows: false })).toBe('large_party');
    expect(pendingReasonFor({ largeParty: false, frequentNoShows: false })).toBe('');
  });

  it('staff PHONE / WALK_IN bookings skip the no-show policy gate', () => {
    expect(staffTookBooking('PHONE', true)).toBe(true);
    expect(staffTookBooking('WALK_IN', true)).toBe(true);
    expect(staffTookBooking('WEB', true)).toBe(false);
    expect(staffTookBooking('PHONE', false)).toBe(false);
    expect(staffTookBooking(undefined, true)).toBe(false);
  });
});
