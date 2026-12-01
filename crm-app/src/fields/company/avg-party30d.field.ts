import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

// From the cabinet's period report (backend VenueReportsService), recomputed every 10 minutes.
export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.avgParty30d,
  type: FieldType.NUMBER,
  name: 'avgParty30d',
  label: 'Средняя компания, гостей',
  icon: 'IconUsersGroup',
  isUIEditable: false,
  isAuditLogged: false,
});
