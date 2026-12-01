import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

// Pay module aggregate (BACKEND_TASKS №78): no names or amounts per person reach the CRM.
export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.laborPct30d,
  type: FieldType.NUMBER,
  name: 'laborPct30d',
  label: 'Доля зарплат в выручке за 30 дней, %',
  icon: 'IconPercentage',
  isUIEditable: false,
  isAuditLogged: false,
});
