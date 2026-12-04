import { formatTime } from '../../core/time/time.js';
import { recordId, stringField, type TwentyClient, type TwentyRecord } from '../../integrations/twenty/twenty.client.js';
import type { ApplicationRow } from './crm.repository.js';
import { onboardingTasks, TASK_PREFIX } from './domain/onboarding-tasks.js';

/** Owns only tasks with our automation key; people's notes, assignees and manual completions stay. */
export async function syncOnboardingTasks(client: TwentyClient, apps: ApplicationRow[], companyIds: Map<string, string>, activities: Array<{ applicationId: string; action: string; createdAt: string }>, clock: () => Date) {
  const existing = new Map<string, TwentyRecord>();
  for (const t of await client.listAll('tasks')) {
    const key = stringField(t, 'seatikoTaskKey');
    if (!key.startsWith(TASK_PREFIX) || !stringField(t, 'seatikoApplicationId')) continue;
    if (existing.has(key)) throw new Error(`Twenty conflict: multiple tasks have Seatiko key "${key}"`);
    existing.set(key, t);
  }
  // Taken after the CRM listing, which can take a while: due dates count from now.
  const now = clock();
  const desired = new Map(
    apps
      .filter((a) => companyIds.has(a.id))
      .flatMap((a) => onboardingTasks(a, activities.filter((e) => e.applicationId === a.id), now))
      .map((t) => [t.key, t]),
  );
  const targets = desired.size ? await client.listAll('taskTargets') : [];
  for (const key of [...desired.keys()].sort()) {
    const task = desired.get(key)!;
    const rec = existing.get(key);
    let id = recordId(rec);
    if (!rec) {
      id = await client.create('tasks', {
        title: task.title,
        bodyV2: { markdown: task.description },
        dueAt: formatTime(task.dueAt),
        status: 'TODO',
        seatikoTaskKey: task.key,
        seatikoApplicationId: task.applicationId,
        seatikoAutoResolved: false,
      });
    } else if (rec.seatikoAutoResolved === true) {
      await client.update('tasks', id, { seatikoAutoResolved: false, ...(stringField(rec, 'status') === 'DONE' ? { status: 'TODO' } : {}) });
    }
    const companyId = companyIds.get(task.applicationId)!;
    if (!targets.some((t) => stringField(t, 'taskId') === id && stringField(t, 'targetCompanyId') === companyId)) {
      await client.create('taskTargets', { taskId: id, targetCompanyId: companyId });
    }
  }
  for (const [key, t] of existing) {
    if (desired.has(key) || stringField(t, 'status') === 'DONE') continue;
    await client.update('tasks', recordId(t), { status: 'DONE', seatikoAutoResolved: true });
  }
}
