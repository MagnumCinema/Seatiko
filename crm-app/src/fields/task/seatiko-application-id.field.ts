import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.task.universalIdentifier,
  universalIdentifier: FIELD.task.seatikoApplicationId,
  type: FieldType.TEXT,
  name: 'seatikoApplicationId',
  label: 'ID заявки в Seatiko',
  icon: 'IconId',
  isUIEditable: false,
  isAuditLogged: false,
});
