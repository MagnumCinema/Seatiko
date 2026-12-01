import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.reservations30d,
  type: FieldType.NUMBER,
  name: 'reservations30d',
  label: 'Броней за 30 дней',
  icon: 'IconCalendarEvent',
  isUIEditable: false,
  isAuditLogged: false,
});
