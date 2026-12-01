import { defineField, FieldType, RelationType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD, OBJECT } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.leads,
  type: FieldType.RELATION,
  name: 'leads',
  label: 'Лиды',
  icon: 'IconTargetArrow',
  isUIEditable: false,
  relationTargetObjectMetadataUniversalIdentifier: OBJECT.lead,
  relationTargetFieldMetadataUniversalIdentifier: FIELD.lead.restaurant,
  universalSettings: { relationType: RelationType.ONE_TO_MANY },
});
