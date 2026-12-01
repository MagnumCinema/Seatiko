import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
  universalIdentifier: FIELD.person.seatikoUserId,
  type: FieldType.TEXT,
  name: 'seatikoUserId',
  label: 'ID в Seatiko',
  icon: 'IconId',
  isUIEditable: false,
  isAuditLogged: false,
});
