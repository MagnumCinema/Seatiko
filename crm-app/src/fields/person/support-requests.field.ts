import { defineField, FieldType, RelationType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD, OBJECT } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
  universalIdentifier: FIELD.person.supportRequests,
  type: FieldType.RELATION,
  name: 'supportRequests',
  label: 'Обращения',
  icon: 'IconLifebuoy',
  isUIEditable: false,
  relationTargetObjectMetadataUniversalIdentifier: OBJECT.supportRequest,
  relationTargetFieldMetadataUniversalIdentifier: FIELD.supportRequest.person,
  universalSettings: { relationType: RelationType.ONE_TO_MANY },
});
