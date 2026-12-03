import { moderationMail } from './moderation-mail.js';

const name = { ru: 'Олива', en: 'Oliva', ro: 'Oliva RO' };

describe('moderation emails to the owner (BACKEND_TASKS №76)', () => {
  it('writes in the owner language with the reason and a link to the cabinet', () => {
    const mail = moderationMail('APPLICATION_REJECTED', { locale: 'ro', name, note: ' Lipsesc fotografii ', cabinetUrl: 'https://seatiko.md/cabinet' });
    expect(mail.subject).toBe('Cererea „Oliva RO” a fost respinsă');
    expect(mail.text).toContain('Motiv: Lipsesc fotografii');
    expect(mail.text).toContain('https://seatiko.md/cabinet');
  });

  it('falls back to Russian and to any filled name; no reason line without a note', () => {
    const mail = moderationMail('APPLICATION_PUBLISHED', { locale: 'de', name: { ru: '', en: 'Oliva', ro: '' }, cabinetUrl: 'http://localhost/cabinet' });
    expect(mail.subject).toBe('«Oliva» опубликовано на Seatiko');
    expect(mail.text).not.toContain('Причина');
  });

  it('has a text for every event in every language', () => {
    const events = ['APPLICATION_APPROVED', 'APPLICATION_REJECTED', 'APPLICATION_PUBLISHED', 'CHANGE_REQUEST_APPROVED', 'CHANGE_REQUEST_REJECTED', 'VENUE_SUSPENDED', 'VENUE_RESTORED', 'BOOKING_PAUSED_BY_ADMIN', 'BOOKING_RESUMED_BY_ADMIN'] as const;
    for (const locale of ['ru', 'en', 'ro'])
      for (const e of events) {
        const mail = moderationMail(e, { locale, name, cabinetUrl: 'x' });
        expect(mail.subject.length, `${locale} ${e}`).toBeGreaterThan(5);
        expect(mail.text).not.toContain('{name}');
      }
  });
});
