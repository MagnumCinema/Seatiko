import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
  universalIdentifier: FIELD.person.shiftsThisWeek,
  type: FieldType.NUMBER,
  name: 'shiftsThisWeek',
  label: 'Смен на этой неделе',
  icon: 'IconCalendarWeek',
  isUIEditable: false,
  isAuditLogged: false,
});
