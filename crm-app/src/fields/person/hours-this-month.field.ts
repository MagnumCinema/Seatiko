import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
  universalIdentifier: FIELD.person.hoursThisMonth,
  type: FieldType.NUMBER,
  name: 'hoursThisMonth',
  label: 'Часов в этом месяце',
  icon: 'IconCalendarMonth',
  isUIEditable: false,
  isAuditLogged: false,
});
