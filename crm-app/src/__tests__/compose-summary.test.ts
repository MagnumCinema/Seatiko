import { describe, expect, it } from 'vitest';

import { composeSummary } from 'src/summary/compose-summary';

describe('morning summary (T6)', () => {
  const restaurants = [
    { name: 'Beer Point', restaurantStatus: 'PUBLISHED', bookingsToday: 7, guestsToday: 20, revenue30dMdl: 25905, noShowRate30d: 11.2, pendingChangeRequests: 1 },
    { name: 'QA', restaurantStatus: 'PUBLISHED', bookingsToday: 8, guestsToday: 22, revenue30dMdl: 10415, noShowRate30d: 20.1, pendingChangeRequests: 0 },
    { name: 'Nou', restaurantStatus: 'SUBMITTED' },
  ];

  it('lists today, the team to-dos, money and no-shows', () => {
    const { title, markdown } = composeSummary({ day: '01.12.2026', restaurants, newSupportRequests: 2, overdueTasks: 0, newLeads: 154 });
    expect(title).toBe('Сводка Seatiko · 01.12.2026');
    expect(markdown).toContain('Броней: **15**, гостей: **42** в 2 ресторанах.');
    expect(markdown).toContain('- Заявок ждут проверки: **1** (Nou)');
    expect(markdown).toContain('- Запросов на изменение профиля: **1**');
    expect(markdown).toContain('- Новых обращений в поддержку: **2**');
    expect(markdown).not.toContain('Просроченных задач');
    expect(markdown).toMatch(/Выручка через Seatiko: \*\*36\s320 MDL\*\*/);
    expect(markdown).toContain('Много неявок (больше 20%): QA — 20.1%.');
    expect(markdown).toContain('Новых лидов без контакта: **154**.');
  });

  it('says when nothing waits', () => {
    expect(composeSummary({ day: '02.12.2026', restaurants: [], newSupportRequests: 0, overdueTasks: 0, newLeads: 0 }).markdown).toContain('- Всё разобрано.');
  });
});
