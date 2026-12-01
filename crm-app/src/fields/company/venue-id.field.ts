import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.venueId,
  type: FieldType.TEXT,
  name: 'venueId',
  label: 'ID заведения в Seatiko',
  icon: 'IconId',
  isUIEditable: false,
  isAuditLogged: false,
});
