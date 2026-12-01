import { defineField, FieldType, RelationType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD, OBJECT } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.months,
  type: FieldType.RELATION,
  name: 'months',
  label: 'Месяцы',
  icon: 'IconCalendarStats',
  isUIEditable: false,
  relationTargetObjectMetadataUniversalIdentifier: OBJECT.venueMonth,
  relationTargetFieldMetadataUniversalIdentifier: FIELD.venueMonth.restaurant,
  universalSettings: { relationType: RelationType.ONE_TO_MANY },
});
