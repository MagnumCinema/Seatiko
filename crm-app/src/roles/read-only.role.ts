import { defineRole } from 'twenty-sdk/define';

import { ROLE } from 'src/constants/universal-identifiers';
import { teamRole } from 'src/roles/team-roles';

export default defineRole({
  universalIdentifier: ROLE.readOnly,
  label: 'Только чтение',
  description: 'Панели и показатели: всё видно, ничего нельзя изменить.',
  icon: 'IconEye',
  ...teamRole,
  recordsPermissions: {
    canReadAllRecords: true,
    canUpdateAllRecords: false,
    canSoftDeleteAllRecords: false,
    canDestroyAllRecords: false,
  },
});
