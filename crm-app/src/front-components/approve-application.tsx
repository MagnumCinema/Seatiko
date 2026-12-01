import { defineFrontComponent } from 'twenty-sdk/define';

import { ACTION_UI } from 'src/constants/universal-identifiers';
import { confirmAction } from 'src/front-components/team-action';

export default defineFrontComponent({
  universalIdentifier: ACTION_UI.approveApplication.front,
  name: 'approve-application',
  description: 'Одобрить заявку',
  isHeadless: true,
  component: confirmAction('approveApplication'),
});
