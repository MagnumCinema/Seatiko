import { defineFrontComponent } from 'twenty-sdk/define';

import { ACTION_UI } from 'src/constants/universal-identifiers';
import { confirmAction } from 'src/front-components/team-action';

export default defineFrontComponent({
  universalIdentifier: ACTION_UI.publishApplication.front,
  name: 'publish-application',
  description: 'Опубликовать ресторан',
  isHeadless: true,
  component: confirmAction('publishApplication'),
});
