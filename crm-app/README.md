# Seatiko — приложение для Twenty CRM

Всё, что описывает, как выглядит CRM команды Seatiko: объекты, поля, канбан, панель, меню, роли. Данные в CRM заливает синхронизация API Seatiko (`backend/src/modules/crm`), она только проверяет, что приложение установлено. План развития — [`docs/TWENTY_PLAN.md`](../docs/TWENTY_PLAN.md), синхронизация — [`docs/TWENTY_CRM_INTEGRATION.md`](../docs/TWENTY_CRM_INTEGRATION.md).

## Что внутри

| Папка | Что |
|---|---|
| `src/objects` | Брони, Смены, Банкеты — объекты Seatiko |
| `src/fields` | поля Seatiko на ресторанах (`company`), людях (`person`) и задачах (`task`) |
| `src/views` | канбан «Seatiko · Подключение ресторанов» |
| `src/page-layouts` | панель «Seatiko — обзор» |
| `src/navigation-menu-items` | папка «Seatiko» в левом меню |
| `src/roles` | роли команды: Продажи, Модерация, Поддержка, Только чтение (Админ — встроенная роль Twenty) |
| `src/logic-functions/post-install.ts` | после установки создаёт запись панели «Seatiko — обзор» |
| `src/constants/universal-identifiers.ts` | идентификаторы всех сущностей — **не менять**: по ним Twenty узнаёт свои объекты и поля |

Поля, которые пишет синхронизация, в CRM только для чтения (`isUIEditable: false`): правку всё равно затрёт следующая синхронизация. Редактировать можно то, что webhook возвращает в Seatiko: описание, кухню, часы, телефоны и email ресторана, язык человека, статус брони и банкета.

## Работа

Нужны Node 24 и Yarn 4 (`corepack`). CLI `twenty` закреплён в `devDependencies`.

```bash
cd crm-app
corepack yarn install
corepack yarn twenty auth login --url http://crm.localhost --name local --use   # один раз
corepack yarn twenty app typecheck
corepack yarn twenty app plan      # что изменится в CRM, без изменений
corepack yarn twenty app apply     # применить к CRM
```

`apply` синхронизирует схему, но не запускает хук установки. Новую версию для сервера (и с хуком) ставят так: поднять `version` в `package.json`, затем `twenty app publish --private` и `twenty app install`.

## Правила

- Новое поле, которое пишет Seatiko: файл в `src/fields/<объект>/`, идентификатор — новый UUID v4 в `universal-identifiers.ts`, и тип в `SYNCED_FIELDS` в `backend/src/integrations/twenty/twenty.client.ts`.
- Удаление поля или объекта из исходников удаляет его в CRM **вместе с данными** — сначала `plan`.
- Twenty сам создаёт таблицу «Все …» для каждого объекта; свои представления — в `src/views` с пунктом меню.
- Функции приложения ходят в API Twenty по `SERVER_INTERNAL_URL` (в `docker-compose.yml` — `http://twenty-server:3000`).
