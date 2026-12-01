import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.photoUrls,
  type: FieldType.TEXT,
  name: 'photoUrls',
  label: 'Фото (ссылки)',
  icon: 'IconPhoto',
  isUIEditable: false,
  isAuditLogged: false,
});
