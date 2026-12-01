import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.menuItemsCount,
  type: FieldType.NUMBER,
  name: 'menuItemsCount',
  label: 'Блюд в меню',
  icon: 'IconToolsKitchen',
  isUIEditable: false,
  isAuditLogged: false,
});
