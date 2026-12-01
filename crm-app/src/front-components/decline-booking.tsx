import { defineFrontComponent } from 'twenty-sdk/define';

import { ACTION_UI } from 'src/constants/universal-identifiers';
import { reasonAction } from 'src/front-components/team-action';

export default defineFrontComponent({
  universalIdentifier: ACTION_UI.declineBooking.front,
  name: 'decline-booking',
  description: 'Отказать в брони',
  component: reasonAction('declineBooking'),
});
