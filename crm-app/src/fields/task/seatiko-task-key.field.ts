import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.task.universalIdentifier,
  universalIdentifier: FIELD.task.seatikoTaskKey,
  type: FieldType.TEXT,
  name: 'seatikoTaskKey',
  label: 'Ключ задачи Seatiko',
  icon: 'IconKey',
  isUIEditable: false,
  isAuditLogged: false,
});
