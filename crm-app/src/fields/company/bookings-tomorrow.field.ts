import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

// From the cabinet's period report (backend VenueReportsService), recomputed every 10 minutes.
export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.bookingsTomorrow,
  type: FieldType.NUMBER,
  name: 'bookingsTomorrow',
  label: 'Броней завтра',
  icon: 'IconCalendarPlus',
  isUIEditable: false,
  isAuditLogged: false,
});
