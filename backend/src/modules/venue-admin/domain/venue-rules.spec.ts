import { clampX, clampY, validBookingRules } from './venue-rules.js';

const base = { bookingIntervalMin: 30, holdMinutes: 15, preorderLeadMin: 30, sessionStartBeforeMin: 60, releaseBeforeMin: 15, maxLateArrivalMin: 30, visitDurationMin: 90, maxVisitDurationMin: 180, confirmMinGuests: null, waitlistCallMin: null, bookingHorizonDays: null, minNoticeMin: null, minPartySize: null, maxPartySize: null, turnoverBufferMin: null, freeCancelBeforeMin: null, noShowLimit: null, noShowLimitAction: null };

describe('booking rules', () => {
  it('accepts defaults and zeros', () => {
    expect(validBookingRules(base)).toBe(true);
    expect(validBookingRules({ ...base, bookingIntervalMin: 0, visitDurationMin: 0, maxLateArrivalMin: null, preorderLeadMin: null })).toBe(true);
  });

  it('0 is a real zero for late arrival and preorder lead (no wait beyond the hold, kitchen at the booking time)', () => {
    expect(validBookingRules({ ...base, holdMinutes: 0, maxLateArrivalMin: 0 })).toBe(true);
    expect(validBookingRules({ ...base, preorderLeadMin: 0 })).toBe(true);
    // Below the hold the guest could never use "I'm coming".
    expect(validBookingRules({ ...base, holdMinutes: 15, maxLateArrivalMin: 0 })).toBe(false);
    expect(validBookingRules({ ...base, maxLateArrivalMin: 121 })).toBe(false);
    expect(validBookingRules({ ...base, preorderLeadMin: -1 })).toBe(false);
  });

  it('refuses out-of-range values and contradictions', () => {
    expect(validBookingRules({ ...base, bookingIntervalMin: 1 })).toBe(false);
    expect(validBookingRules({ ...base, holdMinutes: 61 })).toBe(false);
    expect(validBookingRules({ ...base, preorderLeadMin: 200 })).toBe(false);
    expect(validBookingRules({ ...base, maxLateArrivalMin: 10, holdMinutes: 15 })).toBe(false);
    expect(validBookingRules({ ...base, visitDurationMin: 240, maxVisitDurationMin: 180 })).toBe(false);
  });

  it('manual confirmation from 1 to 50 guests, or off', () => {
    expect(validBookingRules({ ...base, confirmMinGuests: 1 })).toBe(true);
    expect(validBookingRules({ ...base, confirmMinGuests: 8 })).toBe(true);
    expect(validBookingRules({ ...base, confirmMinGuests: 0 })).toBe(false);
    expect(validBookingRules({ ...base, confirmMinGuests: 51 })).toBe(false);
  });

  it('booking window, notice, party sizes, buffer and free cancellation within their ranges (№39–41)', () => {
    expect(validBookingRules({ ...base, bookingHorizonDays: 30, minNoticeMin: 0, minPartySize: 2, maxPartySize: 12, turnoverBufferMin: 15, freeCancelBeforeMin: 180 })).toBe(true);
    expect(validBookingRules({ ...base, bookingHorizonDays: 0 })).toBe(false);
    expect(validBookingRules({ ...base, bookingHorizonDays: 91 })).toBe(false);
    expect(validBookingRules({ ...base, turnoverBufferMin: 61 })).toBe(false);
    expect(validBookingRules({ ...base, minPartySize: 6, maxPartySize: 4 })).toBe(false);
  });

  it('no-show limit is 1–20; action is off / confirm / block (0 rejected — use off)', () => {
    expect(validBookingRules({ ...base, noShowLimit: 1, noShowLimitAction: 'confirm' })).toBe(true);
    expect(validBookingRules({ ...base, noShowLimit: 3, noShowLimitAction: 'block' })).toBe(true);
    expect(validBookingRules({ ...base, noShowLimit: 3, noShowLimitAction: 'off' })).toBe(true);
    expect(validBookingRules({ ...base, noShowLimit: 0, noShowLimitAction: 'confirm' })).toBe(false);
    expect(validBookingRules({ ...base, noShowLimit: -1 })).toBe(false);
    expect(validBookingRules({ ...base, noShowLimit: 21 })).toBe(false);
    expect(validBookingRules({ ...base, noShowLimitAction: 'deposit' })).toBe(false);
  });

  it('keeps tables off the plan edges', () => {
    expect([clampX(0), clampX(1), clampY(0), clampY(1), clampX(0.5)]).toEqual([0.08, 0.92, 0.12, 0.88, 0.5]);
  });
});
