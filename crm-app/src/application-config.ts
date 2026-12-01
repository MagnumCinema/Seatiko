import { defineApplication } from 'twenty-sdk/define';

import { APP_DESCRIPTION, APP_DISPLAY_NAME, APPLICATION_UNIVERSAL_IDENTIFIER, VARIABLE } from 'src/constants/universal-identifiers';

export default defineApplication({
  universalIdentifier: APPLICATION_UNIVERSAL_IDENTIFIER,
  displayName: APP_DISPLAY_NAME,
  description: APP_DESCRIPTION,
  applicationVariables: {
    SEATIKO_API_URL: {
      universalIdentifier: VARIABLE.apiUrl,
      label: 'Адрес API Seatiko',
      description: 'Куда кнопки CRM отправляют решения команды; изнутри docker-compose — http://api.seatiko.local:8080',
      value: 'http://api.seatiko.local:8080',
      isSecret: false,
    },
    SEATIKO_ACTIONS_SECRET: {
      universalIdentifier: VARIABLE.actionsSecret,
      label: 'Секрет действий Seatiko',
      description: 'Тот же, что TWENTY_ACTIONS_SECRET в .env Seatiko: им подписан каждый вызов',
      isSecret: true,
    },
  },
});
