import { defineFrontComponent } from 'twenty-sdk/define';

import { ACTION_UI } from 'src/constants/universal-identifiers';
import { reasonAction } from 'src/front-components/team-action';

export default defineFrontComponent({
  universalIdentifier: ACTION_UI.approveChange.front,
  name: 'approve-change',
  description: 'Одобрить изменение',
  component: reasonAction('approveChange'),
});
