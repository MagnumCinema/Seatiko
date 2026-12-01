import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.staffHoursThisWeek,
  type: FieldType.NUMBER,
  name: 'staffHoursThisWeek',
  label: 'Часов персонала на неделе',
  icon: 'IconClockHour4',
  isUIEditable: false,
  isAuditLogged: false,
});
