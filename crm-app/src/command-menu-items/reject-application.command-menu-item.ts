import { defineCommandMenuItem, everyEquals, numberOfSelectedRecords, selectedRecords, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { ACTION_UI } from 'src/constants/universal-identifiers';

export default defineCommandMenuItem({
  universalIdentifier: ACTION_UI.rejectApplication.command,
  label: 'Отклонить заявку',
  isPinned: true,
  availabilityType: 'RECORD_SELECTION',
  availabilityObjectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  conditionalAvailabilityExpression: numberOfSelectedRecords === 1 && (everyEquals(selectedRecords, 'restaurantStatus', 'SUBMITTED') || everyEquals(selectedRecords, 'restaurantStatus', 'UNDER_REVIEW')),
  frontComponentUniversalIdentifier: ACTION_UI.rejectApplication.front,
});
