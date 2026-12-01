import { defineFrontComponent } from 'twenty-sdk/define';

import { ACTION_UI } from 'src/constants/universal-identifiers';
import { confirmAction } from 'src/front-components/team-action';

export default defineFrontComponent({
  universalIdentifier: ACTION_UI.seatBooking.front,
  name: 'seat-booking',
  description: 'Гость пришёл',
  isHeadless: true,
  component: confirmAction('seatBooking'),
});
