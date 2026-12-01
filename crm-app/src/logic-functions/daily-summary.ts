import { RestApiClient } from 'twenty-client-sdk/rest';
import { defineLogicFunction } from 'twenty-sdk/define';

import { DAILY_SUMMARY_UNIVERSAL_IDENTIFIER } from 'src/constants/universal-identifiers';
import { composeSummary, type SummaryRestaurant } from 'src/summary/compose-summary';

type List<TRecord> = { data?: Record<string, TRecord[] | undefined>; totalCount?: number };

const dayInChisinau = (date: Date) => new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Chisinau', day: '2-digit', month: '2-digit', year: 'numeric' }).format(date);

// Runs as the application (nobody clicks): reads the CRM and writes one note for the team.
const handler = async () => {
  const rest = new RestApiClient();
  const count = async (path: string) => (await rest.get<List<unknown>>(path)).totalCount ?? 0;
  const companies = await rest.get<List<SummaryRestaurant>>('/rest/companies?limit=200&filter=seatikoId[is]:NOT_NULL');
  const now = new Date().toISOString();
  const summary = composeSummary({
    day: dayInChisinau(new Date()),
    restaurants: companies.data?.companies ?? [],
    newSupportRequests: await count('/rest/supportRequests?limit=1&filter=supportStatus[eq]:NEW'),
    overdueTasks: await count(`/rest/tasks?limit=1&filter=and(status[neq]:DONE,dueAt[lt]:"${now}")`),
    newLeads: await count('/rest/leads?limit=1&filter=leadStage[eq]:NEW'),
  });
  await rest.post('/rest/notes', { title: summary.title, bodyV2: { markdown: summary.markdown } });
  return summary;
};

export default defineLogicFunction({
  universalIdentifier: DAILY_SUMMARY_UNIVERSAL_IDENTIFIER,
  name: 'daily-summary',
  description: 'Каждое утро пишет заметку «Сводка Seatiko»: брони на сегодня, что ждёт команду, выручка и неявки за 30 дней',
  timeoutSeconds: 60,
  handler,
  // 07:00 UTC = 09:00 in Chișinău in winter (10:00 in summer).
  cronTriggerSettings: { pattern: '0 7 * * *' },
});
