import { defineField, FieldType, RelationType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD, OBJECT } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.eventRequests,
  type: FieldType.RELATION,
  name: 'eventRequests',
  label: 'Банкеты',
  icon: 'IconConfetti',
  isUIEditable: false,
  relationTargetObjectMetadataUniversalIdentifier: OBJECT.eventRequest,
  relationTargetFieldMetadataUniversalIdentifier: FIELD.eventRequest.restaurant,
  universalSettings: { relationType: RelationType.ONE_TO_MANY },
});
