import { describe, expect, it } from 'vitest';
import { orderReadyCopy, pushLocale, seatDueCopy, shiftRequestCopy, shiftWhen, validPushEndpoint, waiterCallCopy } from './push-copy.js';

describe('push texts', () => {
  it('speaks the recipient language, Russian by default', () => {
    expect(pushLocale('ro')).toBe('ro');
    expect(pushLocale('de')).toBe('ru');
    expect(pushLocale(null)).toBe('ru');
    expect(waiterCallCopy('ru', 5, 'bill')).toEqual({ title: 'Стол 5 зовёт официанта', body: 'просит счёт' });
    expect(waiterCallCopy('en', 0, 'other')).toEqual({ title: 'A guest is calling a waiter', body: '' });
    expect(orderReadyCopy('ro', [3, 4]).title).toBe('Comanda e gata · masa 3, 4');
    expect(orderReadyCopy('en', []).title).toBe('Order ready');
    expect(seatDueCopy('en', 'Ana', 1)).toEqual({ title: 'A table is free for the queue', body: 'Ana, 1 guest' });
    expect(seatDueCopy('ru', '', 4).body).toBe('4 чел.');
    expect(shiftRequestCopy('ru', 'SHIFT_DECLINED', 'Ion', '05.12, 09:00')).toEqual({ title: 'Ion отказался от смены', body: '05.12, 09:00' });
    expect(shiftRequestCopy('en', 'SHIFT_SWAP_REQUESTED', '', '').title).toBe('A team member asks for a swap');
  });

  it('shows the shift start in the venue time zone', () => {
    expect(shiftWhen(new Date('2026-12-05T07:00:00Z'), 'Europe/Chisinau')).toBe('05.12, 09:00');
  });
});

describe('validPushEndpoint', () => {
  it('accepts the browsers push services over https', () => {
    for (const url of [
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://web.push.apple.com/QH8',
      'https://wns2-par02p.notify.windows.com/w/?token=x',
    ])
      expect(validPushEndpoint(url), url).toBe(true);
  });

  it('refuses anything the server should not call', () => {
    for (const url of [
      'http://fcm.googleapis.com/fcm/send/abc',
      'https://169.254.169.254/latest',
      'https://localhost/push',
      'https://fcm.googleapis.com.evil.md/x',
      'https://user:pw@fcm.googleapis.com/x',
      'https://fcm.googleapis.com:8443/x',
      'not a url',
    ])
      expect(validPushEndpoint(url), url).toBe(false);
  });
});
