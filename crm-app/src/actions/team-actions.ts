// The team's buttons (TWENTY_PLAN T3). Each one calls the seatiko-action logic function, which signs
// the call to Seatiko; Seatiko decides with the same rules as /admin and the sync updates the record.

export type ActionKey =
  | 'takeApplication'
  | 'approveApplication'
  | 'rejectApplication'
  | 'publishApplication'
  | 'approveChange'
  | 'rejectChange'
  | 'confirmBooking'
  | 'declineBooking'
  | 'cancelBooking'
  | 'seatBooking'
  | 'noShowBooking'
  | 'replySupport';

export type TeamAction = {
  /** The action name Seatiko knows (POST /api/v1/integrations/twenty/actions). */
  action: string;
  label: string;
  /** none: a confirmation; optional / required: a side panel with a text field. */
  reason: 'none' | 'optional' | 'required';
  question: string;
  done: string;
  danger?: boolean;
};

export const TEAM_ACTIONS: Record<ActionKey, TeamAction> = {
  takeApplication: { action: 'application.take', label: 'Взять на проверку', reason: 'none', question: 'Заявка перейдёт в «На проверке», владелец увидит это в кабинете.', done: 'Заявка взята на проверку' },
  approveApplication: { action: 'application.approve', label: 'Одобрить заявку', reason: 'none', question: 'Владелец получит уведомление, что заявка одобрена.', done: 'Заявка одобрена' },
  rejectApplication: { action: 'application.reject', label: 'Отклонить заявку', reason: 'required', question: 'Причину владелец прочитает в кабинете и сможет исправить заявку.', done: 'Заявка отклонена', danger: true },
  publishApplication: { action: 'application.publish', label: 'Опубликовать ресторан', reason: 'none', question: 'Ресторан появится на карте и в поиске, гости смогут бронировать.', done: 'Ресторан опубликован' },
  approveChange: { action: 'change.approve', label: 'Одобрить изменение', reason: 'optional', question: 'Изменения сразу появятся в профиле ресторана. Комментарий увидит владелец.', done: 'Изменение одобрено' },
  rejectChange: { action: 'change.reject', label: 'Отклонить изменение', reason: 'optional', question: 'Профиль останется прежним. Напишите владельцу, что исправить.', done: 'Изменение отклонено', danger: true },
  confirmBooking: { action: 'reservation.confirm', label: 'Подтвердить бронь', reason: 'none', question: 'Гость получит уведомление, что бронь подтверждена.', done: 'Бронь подтверждена' },
  declineBooking: { action: 'reservation.decline', label: 'Отказать в брони', reason: 'required', question: 'Причину гость прочитает в уведомлении.', done: 'В брони отказано', danger: true },
  cancelBooking: { action: 'reservation.cancel', label: 'Отменить бронь', reason: 'required', question: 'Стол освободится, причину гость прочитает в уведомлении.', done: 'Бронь отменена', danger: true },
  seatBooking: { action: 'reservation.seat', label: 'Гость пришёл', reason: 'none', question: 'Бронь отметится как пришедшая, стол станет занятым.', done: 'Гость отмечен' },
  noShowBooking: { action: 'reservation.no_show', label: 'Гость не пришёл', reason: 'none', question: 'Бронь отметится неявкой, стол освободится.', done: 'Неявка отмечена', danger: true },
  replySupport: { action: 'support.reply', label: 'Ответить письмом', reason: 'required', question: 'Письмо уйдёт из подключённого Gmail команды на email из обращения, с цитатой обращения. Обращение перейдёт в «В работе».', done: 'Ответ отправлен' },
};

/** Seatiko's error codes in words the team can act on. */
const ERRORS: Record<string, string> = {
  actor_not_admin: 'Ваш email в CRM не связан с админом Seatiko — добавьте его в TWENTY_ACTOR_EMAILS',
  invalid_signature: 'Seatiko не принял подпись: секрет приложения не совпадает с TWENTY_ACTIONS_SECRET',
  crm_actions_disabled: 'В Seatiko выключены действия из CRM (нет TWENTY_ACTIONS_SECRET)',
  reason_required: 'Напишите причину',
  not_approvable: 'Опубликовать можно только одобренную заявку',
  invalid_status: 'Заявка уже в другом статусе — обновите страницу',
  conflict: 'Это уже решено — обновите страницу',
  not_found: 'В Seatiko такой записи нет',
  no_seatiko_id: 'У записи нет связи с Seatiko',
  not_configured: 'В настройках приложения не задан секрет действий Seatiko',
  member_required: 'Действие должен выполнить участник CRM',
  unreachable: 'Seatiko не отвечает — попробуйте позже',
  too_early: 'Рано: отметить можно ближе к времени брони',
  email_no_mailbox: 'Подключите Gmail: Settings → Apps preferences → Gmail and Calendar',
  email_no_address: 'В обращении нет email для ответа',
  email_failed: 'Gmail не отправил письмо — попробуйте ещё раз',
};

export const errorText = (code: string) => ERRORS[code] ?? `Seatiko не выполнил действие (${code})`;

export type ActionResponse = { ok: true; email?: 'sent' | 'no_mailbox' | 'no_address' | 'failed' } | { ok: false; error: string };
