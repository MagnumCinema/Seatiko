import { defineCommandMenuItem, everyEquals, numberOfSelectedRecords, selectedRecords, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { ACTION_UI } from 'src/constants/universal-identifiers';

export default defineCommandMenuItem({
  universalIdentifier: ACTION_UI.publishApplication.command,
  label: 'Опубликовать ресторан',
  isPinned: true,
  availabilityType: 'RECORD_SELECTION',
  availabilityObjectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  conditionalAvailabilityExpression: numberOfSelectedRecords === 1 && everyEquals(selectedRecords, 'restaurantStatus', 'APPROVED'),
  frontComponentUniversalIdentifier: ACTION_UI.publishApplication.front,
});
