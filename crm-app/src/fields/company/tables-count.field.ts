import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.tablesCount,
  type: FieldType.NUMBER,
  name: 'tablesCount',
  label: 'Столов',
  icon: 'IconTable',
  isUIEditable: false,
  isAuditLogged: false,
});
