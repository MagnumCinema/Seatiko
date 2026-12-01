import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

// Pay module aggregate (BACKEND_TASKS №78): no names or amounts per person reach the CRM.
export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.payrollEnabled,
  type: FieldType.BOOLEAN,
  name: 'payrollEnabled',
  label: 'Зарплата в Seatiko включена',
  icon: 'IconWallet',
  isUIEditable: false,
  isAuditLogged: false,
});
