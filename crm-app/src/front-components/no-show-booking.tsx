import { defineFrontComponent } from 'twenty-sdk/define';

import { ACTION_UI } from 'src/constants/universal-identifiers';
import { confirmAction } from 'src/front-components/team-action';

export default defineFrontComponent({
  universalIdentifier: ACTION_UI.noShowBooking.front,
  name: 'no-show-booking',
  description: 'Гость не пришёл',
  isHeadless: true,
  component: confirmAction('noShowBooking'),
});
