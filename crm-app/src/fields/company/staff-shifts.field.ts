import { defineField, FieldType, RelationType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD, OBJECT } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.staffShifts,
  type: FieldType.RELATION,
  name: 'staffShifts',
  label: 'Смены',
  icon: 'IconClockHour4',
  isUIEditable: false,
  relationTargetObjectMetadataUniversalIdentifier: OBJECT.staffShift,
  relationTargetFieldMetadataUniversalIdentifier: FIELD.staffShift.restaurant,
  universalSettings: { relationType: RelationType.ONE_TO_MANY },
});
