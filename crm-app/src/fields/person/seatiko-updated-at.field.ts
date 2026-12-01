import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
  universalIdentifier: FIELD.person.seatikoUpdatedAt,
  type: FieldType.DATE_TIME,
  name: 'seatikoUpdatedAt',
  label: 'Обновлено в Seatiko',
  icon: 'IconRefresh',
  isUIEditable: false,
  isAuditLogged: false,
});
