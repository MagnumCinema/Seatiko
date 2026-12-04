# Платежи

Как API принимает деньги и возвращает их (BACKEND_TASKS №6, депозит №41, возвраты №81).

**Сейчас:** только «Оплата в заведении». Онлайн-оплаты, возвратов через Seatiko и депозитов нет. Всё подготовлено так, чтобы банк подключался одним адаптером и переменными окружения, без правок в заказах, бронях и админке.

## Как устроено

```
заказы / брони / админка ──► PaymentsService ──► PaymentProviders ──► адаптер (venue, maib, paynet…)
                                   │
                                   └─► таблицы payments, payment_refunds; журнал платформы
```

- **Порт** — `backend/src/modules/payments/domain/payment-provider.ts`, интерфейс `PaymentProvider`:
  - `createPayment(input)` — начать оплату (`paymentId`, `kind` order | deposit, сумма в целых леях, `idempotencyKey`, описание, язык, `returnUrl`). Онлайн-провайдер отвечает `PENDING` + `checkoutUrl` (страница банка), окончательный статус приходит вебхуком.
  - `getStatus(providerRef)` — статус у провайдера (сверка, потерянный вебхук).
  - `refund({ providerRef, amount, idempotencyKey, reason })` — полный или частичный возврат.
  - `parseWebhook({ headers, rawBody, query })` — проверить подпись по сырому телу и прочитать событие; неподписанное — `401 invalid_signature`.
  - `capabilities` — `onlinePayments`, `refunds`, `partialRefunds`, `webhooks`. API и сайт смотрят на них, а не на имя провайдера.
- **Реестр** — `payment-providers.ts`: `PAYMENT_PROVIDERS` (имя → фабрика), `PaymentProviders.fromEnv(PAYMENTS_PROVIDER)`. Неизвестное имя останавливает старт API (лучше, чем молча не принимать оплату). Провайдер `venue` есть всегда: им записываются деньги, принятые в зале, даже когда банк подключён.
- **Правила** без БД и провайдера — `domain/payment-rules.ts`: переходы статусов по вебхукам (повтор и «опоздавший» FAILED ничего не меняют), сколько ещё можно вернуть, нужен ли депозит.
- **Сервис** — `payments.service.ts`: запись оплаты в зале, старт онлайн-оплаты, хук депозита, карточка оплаты для админки, возврат, приём вебхука.

### Данные

`payments`: `id`, `kind` (order | deposit), `subject_id` (заказ или бронь), `venue_id`, `user_id`, `amount` (целые MDL, как `orders.total`), `currency` MDL, `status` (PENDING / PAID / FAILED / REFUNDED / PARTIALLY_REFUNDED / CANCELLED), `provider`, `provider_ref`, `idempotency_key` (уникальный), `checkout_url`, `failure_reason`, `recorded_by`, `paid_at`, время создания и изменения.

`payment_refunds`: сумма, статус (PENDING / SUCCEEDED / FAILED), причина, `idempotency_key` (уникальный), `provider_ref`, `failure_reason`, кто сделал (`actor_user_id`), время. Каждый отправленный провайдеру возврат пишется в журнал платформы (`payment.refunded` или `payment.refund_failed`, цель — заказ).

Миграция `0033_payments` создаёт таблицы и заводит строку `venue`/`PAID` для заказов, уже закрытых как оплаченные.

### Что происходит сейчас (провайдер `venue`)

| Действие | Результат |
|---|---|
| Персонал закрывает заказ `PAID` | строка `payments` с `provider = venue`, `PAID`, `recorded_by` = сотрудник; повторно не создаётся |
| Гость `POST /api/v1/payments` `method: venue` | как раньше: «оплачу в заведении» |
| Гость `POST /api/v1/payments` `method: app` | `409 provider_unavailable` (раньше заказ сразу становился оплаченным без списания) |
| `GET /api/v1/admin/orders/:id` | `payment` из таблицы: `provider: venue`, `refundable: false`, `refund_unavailable_reason: provider_unavailable` |
| `POST /api/v1/admin/orders/:id/refund` | `409 provider_unavailable`; в админке кнопка «Вернуть деньги» выключена с пояснением |
| `POST /api/v1/payments/webhook/venue` | `404` |
| Депозит `deposit_amount > 0` в правилах брони | `409 provider_unavailable`; в кабинете поле выключено с пометкой |
| `GET /api/v1/payments/methods` | `{ provider: venue, methods: [venue], online_payments: false, refunds: false, deposits: false }` |

### Маршруты

- `GET /api/v1/payments/methods` — публичный: чем можно платить сейчас (сайт: `/account`, кабинет, админка).
- `POST /api/v1/payments` — гость платит заказ (`venue` | `app`).
- `POST /api/v1/payments/webhook/:provider` — публичный, подпись проверяет адаптер; повтор отвечает `200 { result: duplicate }`, неизвестный платёж — `ignored`, чтобы банк перестал повторять.
- `POST /api/v1/admin/orders/:id/refund` — `{ amount?, reason, idempotency_key }` (или заголовок `Idempotency-Key`); без `amount` — всё, что осталось. Тот же ключ возвращает тот же возврат; ключ от другого заказа — `409 idempotency_key_reused`. `400 invalid_amount`, `409 not_refundable`, `409 partial_refund_unsupported`, `503 provider_error`.
- Бронь: `deposit_amount` в `PATCH /api/v1/restaurant/venues/:id/booking-rules` (0–10 000 MDL) и в ответе заведения. При создании брони хук `requestDeposit` возвращает `reservation.deposit` (ожидающий платёж со ссылкой на оплату) — только если провайдер умеет онлайн-оплату и заведение просит депозит.

## Переменные окружения

| Переменная | По умолчанию | Значение |
|---|---|---|
| `PAYMENTS_PROVIDER` | `venue` | Имя адаптера из `PAYMENT_PROVIDERS`. `venue` = только оплата в заведении |

Банк добавляет свои переменные (ниже). Ключи — только в `.env` / Vercel env, не в репозитории.

## Как подключить банк

Stripe не работает с молдавскими продавцами, поэтому реальные варианты — e-commerce шлюз молдавского банка: **MAIB e-commerce** или **Paynet**.

1. Скопировать `providers/bank.skeleton.ts` в `providers/<bank>.provider.ts`, задать `id` (`maib`, `paynet`) и реализовать четыре метода по документации банка. Сеть — только внутри адаптера; суммы в API — целые леи, перевести в формат банка (обычно десятичные леи).
2. Добавить строку в `PAYMENT_PROVIDERS`:
   ```ts
   maib: (env) => new MaibPaymentProvider({ apiUrl: env.MAIB_API_URL!, merchantId: env.MAIB_PROJECT_ID!, merchantSecret: env.MAIB_PROJECT_SECRET!, signatureKey: env.MAIB_SIGNATURE_KEY!, callbackUrl: …, returnUrl: … }),
   ```
   и переменные в `backend/src/config/env.schema.ts`, `.env.example`, `docker-compose.yml`.
3. Зарегистрировать у банка callback `https://<api>/api/v1/payments/webhook/<id>` и адреса возврата гостя на сайт.
4. Тесты адаптера: подпись (верная, неверная, без подписи), разбор событий, перевод сумм. Сервис уже покрыт тестами с поддельным онлайн-провайдером (`payments.service.spec.ts`).
5. Проверить на тестовой среде банка, затем `PAYMENTS_PROVIDER=<id>`. Сайт сам включит оплату в приложении, возвраты в админке и поле депозита в кабинете (по `GET /payments/methods` и `payment.refundable`).

Что осталось решить продукту до включения: ждёт ли бронь оплаты депозита (сейчас бронь создаётся как раньше, депозит — отдельный платёж), что делать с депозитом при отмене и неявке, страница «оплата прошла / не прошла» на сайте.

### MAIB e-commerce (заметки, сверить с актуальной документацией maib)

- Подключение через кабинет продавца maib: проект e-commerce, сначала тестовый, затем боевой после проверки банком.
- Выдают: **Project ID**, **Project Secret** (по ним API выдаёт access token) и **Signature Key** (подпись callback).
- В проекте указываются **Callback URL** (наш вебхук), **Ok URL** и **Fail URL** (куда банк вернёт гостя).
- Оплата: получить токен → создать платёж (сумма, валюта MDL, наш `paymentId` как номер заказа, описание, язык, IP клиента) → ответ с id транзакции и ссылкой на страницу оплаты → итог приходит на callback и доступен запросом информации о платеже. Есть возврат (в том числе частичный).
- Переменные: `MAIB_API_URL`, `MAIB_PROJECT_ID`, `MAIB_PROJECT_SECRET`, `MAIB_SIGNATURE_KEY`.

### Paynet (заметки, сверить с документацией Paynet при подключении)

- Договор с Paynet; выдают код продавца (merchant code), секретный ключ и учётные данные API.
- Гость перенаправляется на платёжную форму Paynet; результат — уведомление (notification URL) на наш вебхук и возврат гостя по URL успеха / отказа.
- Подпись уведомлений проверяется секретным ключом; рецепт подписи — по документации Paynet.
- Переменные: `PAYNET_API_URL`, `PAYNET_MERCHANT_CODE`, `PAYNET_SECRET_KEY`, `PAYNET_USER`, `PAYNET_PASSWORD`.
