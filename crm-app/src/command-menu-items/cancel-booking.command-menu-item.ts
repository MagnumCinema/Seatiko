import { defineCommandMenuItem, everyEquals, numberOfSelectedRecords, selectedRecords } from 'twenty-sdk/define';

import { ACTION_UI, OBJECT } from 'src/constants/universal-identifiers';

export default defineCommandMenuItem({
  universalIdentifier: ACTION_UI.cancelBooking.command,
  label: 'Отменить бронь',
  isPinned: true,
  availabilityType: 'RECORD_SELECTION',
  availabilityObjectUniversalIdentifier: OBJECT.reservation,
  conditionalAvailabilityExpression:
    // The CLI turns this into a string with a regex: no nested parentheses.
    numberOfSelectedRecords === 1 && everyEquals(selectedRecords, 'bookingStatus', 'PENDING') || numberOfSelectedRecords === 1 && everyEquals(selectedRecords, 'bookingStatus', 'CONFIRMED'),
  frontComponentUniversalIdentifier: ACTION_UI.cancelBooking.front,
});
