import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.revenue30dMdl,
  type: FieldType.NUMBER,
  name: 'revenue30dMdl',
  label: 'Выручка за 30 дней, MDL',
  icon: 'IconCash',
  isUIEditable: false,
  isAuditLogged: false,
});
