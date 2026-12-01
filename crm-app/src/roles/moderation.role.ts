import { defineRole } from 'twenty-sdk/define';

import { ROLE } from 'src/constants/universal-identifiers';
import { ALL_RECORDS, readOnly, teamRole } from 'src/roles/team-roles';

export default defineRole({
  universalIdentifier: ROLE.moderation,
  label: 'Модерация',
  description: 'Заявки и профили ресторанов, задачи подключения. Брони, банкеты и смены только для чтения.',
  icon: 'IconShieldCheck',
  ...teamRole,
  recordsPermissions: {
    ...ALL_RECORDS,
    objects: [readOnly('reservation'), readOnly('eventRequest'), readOnly('staffShift')],
  },
});
