// The SMS a guest at the door gets when the host calls them to a table (BACKEND_TASKS №56).

export const SMS_LOCALES = ['ru', 'ro', 'en'] as const;
export type SmsLocale = (typeof SMS_LOCALES)[number];

export const smsLocale = (raw: string | undefined | null): SmsLocale => ((SMS_LOCALES as readonly string[]).includes(raw ?? '') ? (raw as SmsLocale) : 'ru');

/** Venues sometimes have long names; an SMS segment is short (70 characters in Cyrillic). */
const MAX_VENUE = 30;

/** "Oliva: ваш стол готов, стол 5. Подойдите к хостес в течение 10 мин." */
export function tableReadySms(locale: SmsLocale, venue: string, tableNumber: number, minutes: number): string {
  const name = venue.length > MAX_VENUE ? `${venue.slice(0, MAX_VENUE - 1)}…` : venue;
  const table = tableNumber > 0 ? tableNumber : 0;
  switch (locale) {
    case 'ro':
      return `${name}: masa dvs. este gata${table ? `, masa ${table}` : ''}. Veniți la hostess în ${minutes} min.`;
    case 'en':
      return `${name}: your table is ready${table ? `, table ${table}` : ''}. Please come to the host within ${minutes} min.`;
    default:
      return `${name}: ваш стол готов${table ? `, стол ${table}` : ''}. Подойдите к хостес в течение ${minutes} мин.`;
  }
}
