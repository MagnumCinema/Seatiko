import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

// From the cabinet's period report (backend VenueReportsService), recomputed every 10 minutes.
export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.returningGuests30d,
  type: FieldType.NUMBER,
  name: 'returningGuests30d',
  label: 'Постоянные гости за 30 дней, %',
  icon: 'IconRepeat',
  isUIEditable: false,
  isAuditLogged: false,
});
