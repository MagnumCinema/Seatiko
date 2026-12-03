import type { LocalizedString } from '../../database/schema/columns.js';

/** Moderation outcomes the owner hears about by email (BACKEND_TASKS №76). */
export type ModerationEvent =
  | 'APPLICATION_APPROVED'
  | 'APPLICATION_REJECTED'
  | 'APPLICATION_PUBLISHED'
  | 'CHANGE_REQUEST_APPROVED'
  | 'CHANGE_REQUEST_REJECTED'
  | 'VENUE_SUSPENDED'
  | 'VENUE_RESTORED'
  | 'BOOKING_PAUSED_BY_ADMIN'
  | 'BOOKING_RESUMED_BY_ADMIN';

type Lang = 'ru' | 'en' | 'ro';
type Copy = { subject: string; body: string; reason: string; open: string; hello: string; bye: string };

const COPY: Record<Lang, Record<ModerationEvent, Pick<Copy, 'subject' | 'body'>> & Pick<Copy, 'reason' | 'open' | 'hello' | 'bye'>> = {
  ru: {
    hello: 'Здравствуйте!',
    reason: 'Причина',
    open: 'Открыть кабинет',
    bye: 'Команда Seatiko',
    APPLICATION_APPROVED: { subject: 'Заявка «{name}» одобрена', body: 'Заявка заведения «{name}» одобрена модератором. Скоро мы опубликуем его на Seatiko.' },
    APPLICATION_REJECTED: { subject: 'Заявка «{name}» отклонена', body: 'Модератор отклонил заявку заведения «{name}». Исправьте профиль в кабинете и отправьте заявку снова.' },
    APPLICATION_PUBLISHED: { subject: '«{name}» опубликовано на Seatiko', body: 'Заведение «{name}» опубликовано: гости видят его в каталоге и на карте и могут бронировать столы.' },
    CHANGE_REQUEST_APPROVED: { subject: 'Изменения профиля «{name}» приняты', body: 'Модератор принял запрос на изменение профиля «{name}». Изменения уже на сайте.' },
    CHANGE_REQUEST_REJECTED: { subject: 'Изменения профиля «{name}» отклонены', body: 'Модератор отклонил запрос на изменение профиля «{name}». Профиль на сайте остался прежним.' },
    VENUE_SUSPENDED: { subject: '«{name}» временно снято с публикации', body: 'Администратор Seatiko временно снял заведение «{name}» с сайта: его не видно в каталоге и на карте, новые брони не принимаются. Существующие брони сохранены.' },
    VENUE_RESTORED: { subject: '«{name}» снова на Seatiko', body: 'Заведение «{name}» снова опубликовано и принимает брони.' },
    BOOKING_PAUSED_BY_ADMIN: { subject: 'Онлайн-бронь «{name}» приостановлена', body: 'Администратор Seatiko приостановил онлайн-бронь заведения «{name}». Включить её снова можно в правилах брони в кабинете.' },
    BOOKING_RESUMED_BY_ADMIN: { subject: 'Онлайн-бронь «{name}» снова работает', body: 'Администратор Seatiko снова включил онлайн-бронь заведения «{name}».' },
  },
  en: {
    hello: 'Hello,',
    reason: 'Reason',
    open: 'Open your cabinet',
    bye: 'The Seatiko team',
    APPLICATION_APPROVED: { subject: 'Your application "{name}" is approved', body: 'The application of "{name}" is approved. We will publish it on Seatiko soon.' },
    APPLICATION_REJECTED: { subject: 'Your application "{name}" was rejected', body: 'The moderator rejected the application of "{name}". Fix the profile in your cabinet and submit it again.' },
    APPLICATION_PUBLISHED: { subject: '"{name}" is live on Seatiko', body: '"{name}" is published: guests see it in the catalog and on the map and can book tables.' },
    CHANGE_REQUEST_APPROVED: { subject: 'Profile changes of "{name}" accepted', body: 'The moderator accepted the profile change request of "{name}". The changes are live.' },
    CHANGE_REQUEST_REJECTED: { subject: 'Profile changes of "{name}" rejected', body: 'The moderator rejected the profile change request of "{name}". The profile on the site stays as it was.' },
    VENUE_SUSPENDED: { subject: '"{name}" is temporarily off Seatiko', body: 'A Seatiko admin took "{name}" off the site for now: it is not in the catalog or on the map and takes no new bookings. Existing bookings stay.' },
    VENUE_RESTORED: { subject: '"{name}" is back on Seatiko', body: '"{name}" is published again and takes bookings.' },
    BOOKING_PAUSED_BY_ADMIN: { subject: 'Online booking of "{name}" is paused', body: 'A Seatiko admin paused online booking of "{name}". You can turn it back on in the booking rules of your cabinet.' },
    BOOKING_RESUMED_BY_ADMIN: { subject: 'Online booking of "{name}" is back on', body: 'A Seatiko admin turned online booking of "{name}" back on.' },
  },
  ro: {
    hello: 'Bună ziua,',
    reason: 'Motiv',
    open: 'Deschideți cabinetul',
    bye: 'Echipa Seatiko',
    APPLICATION_APPROVED: { subject: 'Cererea „{name}” a fost aprobată', body: 'Cererea localului „{name}” a fost aprobată. În curând o vom publica pe Seatiko.' },
    APPLICATION_REJECTED: { subject: 'Cererea „{name}” a fost respinsă', body: 'Moderatorul a respins cererea localului „{name}”. Corectați profilul în cabinet și trimiteți din nou cererea.' },
    APPLICATION_PUBLISHED: { subject: '„{name}” este publicat pe Seatiko', body: 'Localul „{name}” este publicat: oaspeții îl văd în catalog și pe hartă și pot rezerva mese.' },
    CHANGE_REQUEST_APPROVED: { subject: 'Modificările profilului „{name}” au fost acceptate', body: 'Moderatorul a acceptat cererea de modificare a profilului „{name}”. Modificările sunt deja pe site.' },
    CHANGE_REQUEST_REJECTED: { subject: 'Modificările profilului „{name}” au fost respinse', body: 'Moderatorul a respins cererea de modificare a profilului „{name}”. Profilul de pe site a rămas neschimbat.' },
    VENUE_SUSPENDED: { subject: '„{name}” a fost retras temporar de pe Seatiko', body: 'Un administrator Seatiko a retras temporar localul „{name}” de pe site: nu apare în catalog și pe hartă și nu primește rezervări noi. Rezervările existente rămân.' },
    VENUE_RESTORED: { subject: '„{name}” este din nou pe Seatiko', body: 'Localul „{name}” este din nou publicat și primește rezervări.' },
    BOOKING_PAUSED_BY_ADMIN: { subject: 'Rezervarea online la „{name}” este suspendată', body: 'Un administrator Seatiko a suspendat rezervarea online la „{name}”. O puteți reporni din regulile de rezervare din cabinet.' },
    BOOKING_RESUMED_BY_ADMIN: { subject: 'Rezervarea online la „{name}” funcționează din nou', body: 'Un administrator Seatiko a repornit rezervarea online la „{name}”.' },
  },
};

const LANGS: Lang[] = ['ru', 'en', 'ro'];

/** The owner's email about a moderation outcome, in their language (Russian by default). */
export function moderationMail(event: ModerationEvent, input: { locale: string; name: LocalizedString; note?: string; cabinetUrl: string }) {
  const lang: Lang = (LANGS as string[]).includes(input.locale) ? (input.locale as Lang) : 'ru';
  const copy = COPY[lang];
  const name = input.name[lang] || input.name.ru || input.name.en || input.name.ro || 'Seatiko';
  const fill = (s: string) => s.replaceAll('{name}', name);
  const note = input.note?.trim();
  const text = [copy.hello, '', fill(copy[event].body), ...(note ? ['', `${copy.reason}: ${note}`] : []), '', `${copy.open}:`, input.cabinetUrl, '', copy.bye].join('\n');
  return { subject: fill(copy[event].subject), text };
}
