import { defineCommandMenuItem, noneEquals, numberOfSelectedRecords, selectedRecords } from 'twenty-sdk/define';

import { ACTION_UI, OBJECT } from 'src/constants/universal-identifiers';

export default defineCommandMenuItem({
  universalIdentifier: ACTION_UI.replySupport.command,
  label: 'Ответить письмом',
  isPinned: true,
  availabilityType: 'RECORD_SELECTION',
  availabilityObjectUniversalIdentifier: OBJECT.supportRequest,
  conditionalAvailabilityExpression: numberOfSelectedRecords === 1 && noneEquals(selectedRecords, 'supportStatus', 'RESOLVED'),
  frontComponentUniversalIdentifier: ACTION_UI.replySupport.front,
});
