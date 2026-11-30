import { quotedWaitMinutes } from '../../catalog/domain/booking-rules.js';
import { cleanLine, normalizePhone } from './contact.js';

describe('waitlist phone', () => {
  it('stores Moldovan numbers as +373 and 8 digits', () => {
    for (const raw of ['069 123 456', '69123456', '+373 69 123 456', '373-69-123-456', '(069) 12-34-56', '0037369123456']) {
      expect(normalizePhone(raw), raw).toBe('+37369123456');
    }
    expect(normalizePhone('0231 2 44 11')).toBe('+37323124411');
  });

  it('keeps foreign numbers, empty stays empty, refuses the rest', () => {
    expect(normalizePhone('+40 721 234 567')).toBe('+40721234567');
    expect(normalizePhone('  ')).toBe('');
    for (const raw of ['12345', 'call me', '+373 69 123', '069 123 4567 89']) expect(normalizePhone(raw), raw).toBeUndefined();
  });
});

describe('waitlist name and quote', () => {
  it('one clean line', () => {
    expect(cleanLine('  Ion\t\nPopescu\u202E ')).toBe('Ion Popescu');
  });

  it('no wait while a free table is left; then turnovers spread over the floor', () => {
    expect(quotedWaitMinutes(1, 2, 10, 90)).toBe(0);
    expect(quotedWaitMinutes(1, 0, 10, 90)).toBe(9);
    expect(quotedWaitMinutes(3, 1, 10, 90)).toBe(18);
    expect(quotedWaitMinutes(1, 0, 0, 60)).toBe(60);
  });
});
