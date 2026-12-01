import { defineCommandMenuItem, everyEquals, numberOfSelectedRecords, selectedRecords, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { ACTION_UI } from 'src/constants/universal-identifiers';

export default defineCommandMenuItem({
  universalIdentifier: ACTION_UI.approveApplication.command,
  label: 'Одобрить заявку',
  isPinned: true,
  availabilityType: 'RECORD_SELECTION',
  availabilityObjectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  // The CLI copies this expression as text (no comments inside, no nested parentheses).
  conditionalAvailabilityExpression: numberOfSelectedRecords === 1 && everyEquals(selectedRecords, 'restaurantStatus', 'SUBMITTED') || numberOfSelectedRecords === 1 && everyEquals(selectedRecords, 'restaurantStatus', 'UNDER_REVIEW'),
  frontComponentUniversalIdentifier: ACTION_UI.approveApplication.front,
});
