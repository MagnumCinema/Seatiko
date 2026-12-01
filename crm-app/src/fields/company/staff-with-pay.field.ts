import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

// Pay module aggregate (BACKEND_TASKS №78): no names or amounts per person reach the CRM.
export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.staffWithPay,
  type: FieldType.NUMBER,
  name: 'staffWithPay',
  label: 'Сотрудников с настроенной оплатой',
  icon: 'IconUsers',
  isUIEditable: false,
  isAuditLogged: false,
});
