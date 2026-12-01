import { defineSkill } from 'twenty-sdk/define';

import { AI } from 'src/constants/universal-identifiers';

export default defineSkill({
  universalIdentifier: AI.supportTriage,
  name: 'support-triage',
  label: 'Разбор обращения',
  description: 'Что случилось, срочность и черновик ответа',
  icon: 'IconLifebuoy',
  content: `Разбор обращения (Обращение / supportRequest):
1. В одну строку: кто пишет (гость, заведение), о чём, что просит.
2. Срочность: высокая — бронь сегодня или завтра, деньги, жалоба на обслуживание; средняя — вопрос по аккаунту или заведению; низкая — остальное.
3. Связанные записи: бронь, ресторан, прошлые обращения этого человека.
4. Черновик ответа 3–6 предложений, вежливо, без обещаний, которые команда не может выполнить. Его отправят кнопкой «Ответить письмом».`,
});
