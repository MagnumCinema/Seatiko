import type { LocalizedString } from '../../database/schema/columns.js';

export type MailLocale = 'ru' | 'en' | 'ro';

const pick = (locale?: string): MailLocale => (locale === 'en' || locale === 'ro' ? locale : 'ru');

const COPY: Record<
  MailLocale,
  {
    subject: (city: string) => string;
    body: (city: string, siteUrl: string, unsubUrl: string) => string;
  }
> = {
  ru: {
    subject: (city) => `Seatiko уже в городе ${city}`,
    body: (city, siteUrl, unsubUrl) =>
      [
        `Здравствуйте!`,
        '',
        `Seatiko запустился в городе ${city}: можно смотреть заведения и бронировать столы онлайн.`,
        '',
        `Открыть Seatiko:`,
        siteUrl,
        '',
        `Отписаться от таких писем:`,
        unsubUrl,
      ].join('\n'),
  },
  en: {
    subject: (city) => `Seatiko is live in ${city}`,
    body: (city, siteUrl, unsubUrl) =>
      [
        `Hello,`,
        '',
        `Seatiko is now live in ${city}: browse venues and book tables online.`,
        '',
        `Open Seatiko:`,
        siteUrl,
        '',
        `Unsubscribe:`,
        unsubUrl,
      ].join('\n'),
  },
  ro: {
    subject: (city) => `Seatiko este disponibil în ${city}`,
    body: (city, siteUrl, unsubUrl) =>
      [
        `Bună ziua,`,
        '',
        `Seatiko este acum disponibil în ${city}: puteți vedea localurile și rezerva mese online.`,
        '',
        `Deschideți Seatiko:`,
        siteUrl,
        '',
        `Dezabonare:`,
        unsubUrl,
      ].join('\n'),
  },
};

/** Launch notice for a coming-soon subscriber, in their language (BACKEND_TASKS №72). */
export function cityLaunchMail(input: {
  locale?: string;
  name: LocalizedString;
  siteUrl: string;
  unsubUrl: string;
}): { subject: string; text: string } {
  const lang = pick(input.locale);
  const city = input.name[lang] || input.name.ru || input.name.en || input.name.ro || 'Seatiko';
  const t = COPY[lang];
  return { subject: t.subject(city), text: t.body(city, input.siteUrl, input.unsubUrl) };
}
