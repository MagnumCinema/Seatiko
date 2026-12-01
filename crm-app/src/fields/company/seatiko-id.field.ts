import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.seatikoId,
  type: FieldType.TEXT,
  name: 'seatikoId',
  label: 'ID заявки в Seatiko',
  icon: 'IconId',
  isUIEditable: false,
  isAuditLogged: false,
});
