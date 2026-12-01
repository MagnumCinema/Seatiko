import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

// Pay module aggregate (BACKEND_TASKS №78): no names or amounts per person reach the CRM.
export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.lastClosedPayPeriod,
  type: FieldType.DATE,
  name: 'lastClosedPayPeriod',
  label: 'Последний закрытый период зарплаты',
  icon: 'IconCalendarCheck',
  isUIEditable: false,
  isAuditLogged: false,
});
