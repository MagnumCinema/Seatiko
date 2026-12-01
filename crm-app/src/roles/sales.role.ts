import { defineRole } from 'twenty-sdk/define';

import { ROLE } from 'src/constants/universal-identifiers';
import { ALL_RECORDS, hidden, teamRole } from 'src/roles/team-roles';

export default defineRole({
  universalIdentifier: ROLE.sales,
  label: 'Продажи',
  description: 'Рестораны, люди, сделки и задачи. Брони, банкеты и смены не видны: там данные гостей и сотрудников заведений.',
  icon: 'IconTargetArrow',
  ...teamRole,
  recordsPermissions: {
    ...ALL_RECORDS,
    objects: [hidden('reservation'), hidden('eventRequest'), hidden('staffShift')],
  },
});
