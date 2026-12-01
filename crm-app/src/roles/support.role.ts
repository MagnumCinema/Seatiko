import { defineRole } from 'twenty-sdk/define';

import { ROLE } from 'src/constants/universal-identifiers';
import { ALL_RECORDS, readOnly, teamRole } from 'src/roles/team-roles';

export default defineRole({
  universalIdentifier: ROLE.support,
  label: 'Поддержка',
  description: 'Гости и их брони, банкеты, обращения. Смены только для чтения.',
  icon: 'IconLifebuoy',
  ...teamRole,
  recordsPermissions: {
    ...ALL_RECORDS,
    objects: [readOnly('staffShift')],
  },
});
