import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.seatsCount,
  type: FieldType.NUMBER,
  name: 'seatsCount',
  label: 'Мест',
  icon: 'IconArmchair',
  isUIEditable: false,
  isAuditLogged: false,
});
