import { defineFrontComponent } from 'twenty-sdk/define';

import { ACTION_UI } from 'src/constants/universal-identifiers';
import { confirmAction } from 'src/front-components/team-action';

export default defineFrontComponent({
  universalIdentifier: ACTION_UI.takeApplication.front,
  name: 'take-application',
  description: 'Взять на проверку',
  isHeadless: true,
  component: confirmAction('takeApplication'),
});
