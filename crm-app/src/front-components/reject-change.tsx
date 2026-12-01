import { defineFrontComponent } from 'twenty-sdk/define';

import { ACTION_UI } from 'src/constants/universal-identifiers';
import { reasonAction } from 'src/front-components/team-action';

export default defineFrontComponent({
  universalIdentifier: ACTION_UI.rejectChange.front,
  name: 'reject-change',
  description: 'Отклонить изменение',
  component: reasonAction('rejectChange'),
});
