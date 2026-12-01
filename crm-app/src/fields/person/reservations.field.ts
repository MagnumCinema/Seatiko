import { defineField, FieldType, RelationType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD, OBJECT } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
  universalIdentifier: FIELD.person.reservations,
  type: FieldType.RELATION,
  name: 'reservations',
  label: 'Брони',
  icon: 'IconCalendarEvent',
  isUIEditable: false,
  relationTargetObjectMetadataUniversalIdentifier: OBJECT.reservation,
  relationTargetFieldMetadataUniversalIdentifier: FIELD.reservation.guest,
  universalSettings: { relationType: RelationType.ONE_TO_MANY },
});
