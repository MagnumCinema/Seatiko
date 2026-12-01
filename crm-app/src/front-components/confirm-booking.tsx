import { defineFrontComponent } from 'twenty-sdk/define';

import { ACTION_UI } from 'src/constants/universal-identifiers';
import { confirmAction } from 'src/front-components/team-action';

export default defineFrontComponent({
  universalIdentifier: ACTION_UI.confirmBooking.front,
  name: 'confirm-booking',
  description: 'Подтвердить бронь',
  isHeadless: true,
  component: confirmAction('confirmBooking'),
});
