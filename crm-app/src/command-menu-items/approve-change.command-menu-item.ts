import { defineCommandMenuItem, everyEquals, numberOfSelectedRecords, selectedRecords } from 'twenty-sdk/define';

import { ACTION_UI, OBJECT } from 'src/constants/universal-identifiers';

export default defineCommandMenuItem({
  universalIdentifier: ACTION_UI.approveChange.command,
  label: 'Одобрить изменение',
  isPinned: true,
  availabilityType: 'RECORD_SELECTION',
  availabilityObjectUniversalIdentifier: OBJECT.changeRequest,
  conditionalAvailabilityExpression: numberOfSelectedRecords === 1 && everyEquals(selectedRecords, 'requestStatus', 'PENDING'),
  frontComponentUniversalIdentifier: ACTION_UI.approveChange.front,
});
