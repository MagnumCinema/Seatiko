import { describe, expect, it } from 'vitest';
import { smsLocale, tableReadySms } from './sms.js';

describe('table ready SMS', () => {
  it('in the guest language, the table and how long it is held', () => {
    expect(tableReadySms('ru', 'Oliva', 5, 10)).toBe('Oliva: ваш стол готов, стол 5. Подойдите к хостес в течение 10 мин.');
    expect(tableReadySms('ro', 'Oliva', 5, 10)).toBe('Oliva: masa dvs. este gata, masa 5. Veniți la hostess în 10 min.');
    expect(tableReadySms('en', 'Oliva', 0, 15)).toBe('Oliva: your table is ready. Please come to the host within 15 min.');
  });

  it('keeps a long venue name short, Russian when the language is unknown', () => {
    const text = tableReadySms(smsLocale('de'), 'Ресторан с очень длинным названием у озера', 2, 10);
    expect(text.startsWith('Ресторан с очень длинным назв…: ваш стол готов')).toBe(true);
    expect(smsLocale('ro')).toBe('ro');
    expect(smsLocale(undefined)).toBe('ru');
  });
});
