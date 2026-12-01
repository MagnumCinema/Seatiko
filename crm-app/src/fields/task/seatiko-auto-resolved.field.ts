import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.task.universalIdentifier,
  universalIdentifier: FIELD.task.seatikoAutoResolved,
  type: FieldType.BOOLEAN,
  name: 'seatikoAutoResolved',
  label: 'Закрыта Seatiko автоматически',
  icon: 'IconRobot',
  isUIEditable: false,
  isAuditLogged: false,
});
