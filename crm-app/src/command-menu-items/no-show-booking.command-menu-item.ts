import { defineCommandMenuItem, everyEquals, numberOfSelectedRecords, selectedRecords } from 'twenty-sdk/define';

import { ACTION_UI, OBJECT } from 'src/constants/universal-identifiers';

export default defineCommandMenuItem({
  universalIdentifier: ACTION_UI.noShowBooking.command,
  label: 'Гость не пришёл',
  isPinned: true,
  availabilityType: 'RECORD_SELECTION',
  availabilityObjectUniversalIdentifier: OBJECT.reservation,
  conditionalAvailabilityExpression: numberOfSelectedRecords === 1 && everyEquals(selectedRecords, 'bookingStatus', 'CONFIRMED'),
  frontComponentUniversalIdentifier: ACTION_UI.noShowBooking.front,
});
