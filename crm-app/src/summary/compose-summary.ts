// The team's morning summary (TWENTY_PLAN T6): what needs attention today, from the CRM's own records.

export type SummaryRestaurant = {
  name: string;
  restaurantStatus?: string | null;
  bookingsToday?: number | null;
  guestsToday?: number | null;
  revenue30dMdl?: number | null;
  noShowRate30d?: number | null;
  pendingChangeRequests?: number | null;
};

export type SummaryInput = {
  day: string;
  restaurants: SummaryRestaurant[];
  newSupportRequests: number;
  overdueTasks: number;
  newLeads: number;
};

const n = (v: number | null | undefined) => v ?? 0;
const money = (v: number) => `${Math.round(v).toLocaleString('ru-RU')} MDL`;
/** No-show rate above this is worth a call to the restaurant. */
const NO_SHOW_ALERT = 20;

export function composeSummary(input: SummaryInput): { title: string; markdown: string } {
  const live = input.restaurants.filter((r) => r.restaurantStatus === 'PUBLISHED');
  const waiting = input.restaurants.filter((r) => r.restaurantStatus === 'SUBMITTED' || r.restaurantStatus === 'UNDER_REVIEW');
  const changes = input.restaurants.reduce((sum, r) => sum + n(r.pendingChangeRequests), 0);
  const noShows = live.filter((r) => n(r.noShowRate30d) > NO_SHOW_ALERT).sort((a, b) => n(b.noShowRate30d) - n(a.noShowRate30d));

  const todo = [
    waiting.length && `Заявок ждут проверки: **${waiting.length}** (${waiting.map((r) => r.name).join(', ')})`,
    changes && `Запросов на изменение профиля: **${changes}**`,
    input.newSupportRequests && `Новых обращений в поддержку: **${input.newSupportRequests}**`,
    input.overdueTasks && `Просроченных задач: **${input.overdueTasks}**`,
  ].filter(Boolean);

  const lines = [
    '## Сегодня',
    `Броней: **${live.reduce((s, r) => s + n(r.bookingsToday), 0)}**, гостей: **${live.reduce((s, r) => s + n(r.guestsToday), 0)}** в ${live.length} ресторанах.`,
    '',
    '## Нужно сделать',
    ...(todo.length ? todo.map((t) => `- ${t}`) : ['- Всё разобрано.']),
    '',
    '## За 30 дней',
    `Выручка через Seatiko: **${money(live.reduce((s, r) => s + n(r.revenue30dMdl), 0))}**.`,
    ...(noShows.length ? [`Много неявок (больше ${NO_SHOW_ALERT}%): ${noShows.map((r) => `${r.name} — ${n(r.noShowRate30d)}%`).join(', ')}.`] : []),
    '',
    '## Продажи',
    `Новых лидов без контакта: **${input.newLeads}**.`,
  ];
  return { title: `Сводка Seatiko · ${input.day}`, markdown: lines.join('\n') };
}
