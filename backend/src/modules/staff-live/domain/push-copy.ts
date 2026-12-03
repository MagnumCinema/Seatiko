// What a staff push says (BACKEND_TASKS №55), in the recipient's language. The service worker shows
// `title` / `body` as they are; the panel opens `url`.

export type PushLocale = 'ru' | 'ro' | 'en';
export const pushLocale = (raw: string | null | undefined): PushLocale => (raw === 'ro' || raw === 'en' ? raw : 'ru');

const pick = <T>(locale: PushLocale, t: Record<PushLocale, T>): T => t[locale];

const REASONS: Record<string, Record<PushLocale, string>> = {
  bill: { ru: 'просит счёт', ro: 'cere nota', en: 'asks for the bill' },
  order: { ru: 'хочет заказать', ro: 'vrea să comande', en: 'wants to order' },
  question: { ru: 'есть вопрос', ro: 'are o întrebare', en: 'has a question' },
};

/** "Стол 5 зовёт официанта" · "просит счёт". */
export function waiterCallCopy(locale: PushLocale, tableNumber: number, reason: string) {
  const title = tableNumber
    ? pick(locale, { ru: `Стол ${tableNumber} зовёт официанта`, ro: `Masa ${tableNumber} cheamă ospătarul`, en: `Table ${tableNumber} is calling a waiter` })
    : pick(locale, { ru: 'Гость зовёт официанта', ro: 'Un oaspete cheamă ospătarul', en: 'A guest is calling a waiter' });
  const body = REASONS[reason] ? pick(locale, REASONS[reason]) : '';
  return { title, body };
}

/** "Заказ готов · стол 5". */
export function orderReadyCopy(locale: PushLocale, tableNumbers: number[]) {
  const tables = tableNumbers.join(', ');
  const title = tables
    ? pick(locale, { ru: `Заказ готов · стол ${tables}`, ro: `Comanda e gata · masa ${tables}`, en: `Order ready · table ${tables}` })
    : pick(locale, { ru: 'Заказ готов', ro: 'Comanda e gata', en: 'Order ready' });
  return { title, body: pick(locale, { ru: 'Отнесите к столу', ro: 'Duceți-o la masă', en: 'Take it to the table' }) };
}

/** "Свободен стол для гостя из очереди" · "Ana, 4 гостя". */
export function seatDueCopy(locale: PushLocale, guestName: string, guests: number) {
  const title = pick(locale, { ru: 'Свободен стол для гостя из очереди', ro: 'Masă liberă pentru un oaspete din coadă', en: 'A table is free for the queue' });
  const people = pick(locale, { ru: `${guests} чел.`, ro: `${guests} pers.`, en: `${guests} ${guests === 1 ? 'guest' : 'guests'}` });
  return { title, body: guestName ? `${guestName}, ${people}` : people };
}

export type ShiftRequestKind = 'SHIFT_DECLINED' | 'SHIFT_SWAP_REQUESTED' | 'SHIFT_REQUEST_WITHDRAWN';

/** "Ion отказался от смены" · "05.12, 09:00". */
export function shiftRequestCopy(locale: PushLocale, kind: ShiftRequestKind, staffName: string, when: string) {
  const who = staffName || pick(locale, { ru: 'Сотрудник', ro: 'Un angajat', en: 'A team member' });
  const titles: Record<ShiftRequestKind, Record<PushLocale, string>> = {
    SHIFT_DECLINED: { ru: `${who} отказался от смены`, ro: `${who} a refuzat tura`, en: `${who} declined a shift` },
    SHIFT_SWAP_REQUESTED: { ru: `${who} просит замену`, ro: `${who} cere înlocuire`, en: `${who} asks for a swap` },
    SHIFT_REQUEST_WITHDRAWN: { ru: `${who} снова выходит на смену`, ro: `${who} revine la tură`, en: `${who} takes the shift back` },
  };
  return { title: pick(locale, titles[kind]), body: when };
}

/** "05.12, 09:00" in the venue's time zone. */
export function shiftWhen(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('ru-RU', { timeZone, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
}

/**
 * Push services browsers use (Chrome / Edge / Firefox / Safari). The server only sends to these, so
 * a subscription cannot make it POST to an arbitrary or internal address.
 */
const PUSH_HOSTS = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'];
const PUSH_SUFFIXES = ['.notify.windows.com', '.push.services.mozilla.com', '.googleapis.com', '.push.apple.com'];

export function validPushEndpoint(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_HOSTS.includes(host) || PUSH_SUFFIXES.some((s) => host.endsWith(s));
}
