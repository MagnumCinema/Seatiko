import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD } from 'src/constants/universal-identifiers';

// From the cabinet's period report (backend VenueReportsService), recomputed every 10 minutes.
export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.avgCheckPerGuestMdl,
  type: FieldType.NUMBER,
  name: 'avgCheckPerGuestMdl',
  label: 'Чек на гостя за 30 дней, MDL',
  icon: 'IconReceipt2',
  isUIEditable: false,
  isAuditLogged: false,
});
