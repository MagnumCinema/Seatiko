import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.orders30d,
  type: FieldType.NUMBER,
  name: 'orders30d',
  label: 'Заказов за 30 дней',
  icon: 'IconShoppingBag',
  isUIEditable: false,
  isAuditLogged: false,
});
