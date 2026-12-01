import { actorEmails, crmActionBody, seatikoEmailOf } from './crm-actions.js';
import { changeText, valueText } from './change-text.js';

describe('CRM actions (T3)', () => {
  it('accepts a known action with the member email', () => {
    expect(crmActionBody.parse({ action: 'application.approve', id: 'app-1', actor_email: 'team@seatiko.md' })).toEqual({ action: 'application.approve', id: 'app-1', reason: '', actor_email: 'team@seatiko.md' });
  });

  it('wants a reason where the owner or guest reads one', () => {
    const r = crmActionBody.safeParse({ action: 'application.reject', id: 'app-1', reason: '  ', actor_email: 'team@seatiko.md' });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe('reason_required');
    expect(crmActionBody.safeParse({ action: 'reservation.cancel', id: 'r-1', reason: 'Закрыто на ремонт', actor_email: 'team@seatiko.md' }).success).toBe(true);
    expect(crmActionBody.safeParse({ action: 'change.reject', id: 'c-1', actor_email: 'team@seatiko.md' }).success).toBe(true);
  });

  it('refuses unknown actions and missing actors', () => {
    expect(crmActionBody.safeParse({ action: 'application.delete', id: 'a', actor_email: 'team@seatiko.md' }).success).toBe(false);
    expect(crmActionBody.safeParse({ action: 'application.take', id: 'a', actor_email: 'nobody' }).success).toBe(false);
  });

  it('maps CRM emails to Seatiko admin emails', () => {
    const map = actorEmails(' Admin@Seatiko.localhost = admin@seatiko.local , broken, a@b=');
    expect([...map]).toEqual([['admin@seatiko.localhost', 'admin@seatiko.local']]);
    expect(seatikoEmailOf('ADMIN@seatiko.localhost', map)).toBe('admin@seatiko.local');
    expect(seatikoEmailOf('Team@Seatiko.md', map)).toBe('team@seatiko.md');
    expect(actorEmails(undefined).size).toBe(0);
  });
});

describe('change request text', () => {
  it('writes one "было → стало" line per field and counts photos', () => {
    const text = changeText([
      { field: 'description', before: { ru: 'Старое', en: 'Old', ro: 'Vechi' }, after: { ru: 'Новое', en: 'New', ro: 'Nou' } },
      { field: 'cuisine', before: ['pizza'], after: ['pizza', 'pasta'] },
      { field: 'location', before: { lat: 47.7617, lng: 27.9289 }, after: { lat: 47.76171, lng: 27.92901 } },
      { field: 'price_level', before: 2, after: 3 },
      { field: 'photos', before: null, after: 'https://cdn/x.jpg' },
      { field: 'photos', before: 'https://cdn/a.jpg', after: null },
      { field: 'photos', before: null, after: 'https://cdn/y.jpg' },
    ]);
    expect(text).toBe(['Описание: Старое → Новое', 'Кухня: pizza → pizza, pasta', 'Точка на карте: 47.76170, 27.92890 → 47.76171, 27.92901', 'Уровень цен: 2 → 3', 'Фото: +2 / −1'].join('\n'));
  });

  it('shows empty values as a dash and shortens long ones', () => {
    expect(valueText('')).toBe('—');
    expect(valueText([])).toBe('—');
    expect(valueText({ ru: '', ro: 'Doar română' })).toBe('Doar română');
    expect(valueText('x'.repeat(300))).toHaveLength(160);
  });
});
