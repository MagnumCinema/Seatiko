import { defineAgent } from 'twenty-sdk/define';

import { ASSISTANT_NAME, ASSISTANT_PROMPT } from 'src/agents/assistant-prompt';
import { AI } from 'src/constants/universal-identifiers';

// The team's helper in the CRM chat (TWENTY_PLAN T6). It reads records; letters and decisions stay with
// people: it drafts, a person sends with the record's buttons.
export default defineAgent({
  universalIdentifier: AI.agent,
  name: 'seatiko-assistant',
  label: ASSISTANT_NAME,
  description: 'Сводка по ресторану, черновик письма владельцу, разбор обращения',
  icon: 'IconSparkles',
  avatarColor: 'orange',
  prompt: ASSISTANT_PROMPT,
});
