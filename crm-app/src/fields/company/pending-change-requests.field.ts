import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.pendingChangeRequests,
  type: FieldType.NUMBER,
  name: 'pendingChangeRequests',
  label: 'Запросов ждут модерации',
  icon: 'IconFileDiff',
  isUIEditable: false,
  isAuditLogged: false,
});
