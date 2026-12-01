import { defineCommandMenuItem, everyEquals, numberOfSelectedRecords, selectedRecords } from 'twenty-sdk/define';

import { ACTION_UI, OBJECT } from 'src/constants/universal-identifiers';

export default defineCommandMenuItem({
  universalIdentifier: ACTION_UI.cancelBooking.command,
  label: 'Отменить бронь',
  isPinned: true,
  availabilityType: 'RECORD_SELECTION',
  availabilityObjectUniversalIdentifier: OBJECT.reservation,
  // The CLI copies this expression as text (no comments inside, no nested parentheses).
  conditionalAvailabilityExpression: numberOfSelectedRecords === 1 && everyEquals(selectedRecords, 'bookingStatus', 'PENDING') || numberOfSelectedRecords === 1 && everyEquals(selectedRecords, 'bookingStatus', 'CONFIRMED'),
  frontComponentUniversalIdentifier: ACTION_UI.cancelBooking.front,
});
