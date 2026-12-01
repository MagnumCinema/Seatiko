import { defineField, FieldType, RelationType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD, OBJECT } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.changeRequests,
  type: FieldType.RELATION,
  name: 'changeRequests',
  label: 'Запросы на изменение',
  icon: 'IconFileDiff',
  isUIEditable: false,
  relationTargetObjectMetadataUniversalIdentifier: OBJECT.changeRequest,
  relationTargetFieldMetadataUniversalIdentifier: FIELD.changeRequest.restaurant,
  universalSettings: { relationType: RelationType.ONE_TO_MANY },
});
