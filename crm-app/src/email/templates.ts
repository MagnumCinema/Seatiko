// Letters the team sends from the CRM through its Gmail (TWENTY_PLAN T4, T6). Plain text in, a TipTap
// email document out (the body format Twenty's sendEmail takes).

type Paragraph = { type: 'paragraph'; content?: Array<{ type: 'text'; text: string } | { type: 'hardBreak' }> };
export type EmailDocument = { type: 'doc'; content: Paragraph[] };

/** Blank lines split paragraphs; single line breaks stay as breaks. */
export function textToEmailDocument(text: string): EmailDocument {
  const paragraphs = text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p): Paragraph => {
      const lines = p.split('\n');
      const content = lines.flatMap((line, i) => [...(i ? [{ type: 'hardBreak' as const }] : []), ...(line ? [{ type: 'text' as const, text: line }] : [])]);
      return content.length ? { type: 'paragraph', content } : { type: 'paragraph' };
    });
  return { type: 'doc', content: paragraphs.length ? paragraphs : [{ type: 'paragraph' }] };
}

const SIGNATURE = 'Команда Seatiko';
const CABINET = 'https://seatiko.md/cabinet';

export type OwnerLetter = 'application.approve' | 'application.reject' | 'application.publish' | 'change.approve' | 'change.reject';

/** The owner's letter after a team decision; `reason` is the rejection reason or the team's comment. */
export function ownerLetter(action: OwnerLetter, restaurant: string, reason = ''): { subject: string; text: string } {
  const comment = reason.trim();
  switch (action) {
    case 'application.approve':
      return {
        subject: `Заявка «${restaurant}» одобрена`,
        text: `Здравствуйте!\n\nЗаявка «${restaurant}» прошла проверку и одобрена. Скоро мы опубликуем заведение: оно появится на карте и в поиске, гости смогут бронировать.\n\nПроверьте столы, меню и правила брони в кабинете: ${CABINET}\n\n${SIGNATURE}`,
      };
    case 'application.reject':
      return {
        subject: `Заявка «${restaurant}»: нужны исправления`,
        text: `Здравствуйте!\n\nМы проверили заявку «${restaurant}» и пока не можем её одобрить.\n\nПричина: ${comment || 'см. кабинет'}\n\nИсправьте, пожалуйста, заявку в кабинете и отправьте её снова: ${CABINET}\n\n${SIGNATURE}`,
      };
    case 'application.publish':
      return {
        subject: `«${restaurant}» опубликован в Seatiko`,
        text: `Здравствуйте!\n\nЗаведение «${restaurant}» опубликовано: гости уже видят его на карте и могут бронировать столы.\n\nБрони, зал, меню и команда — в кабинете: ${CABINET}\n\n${SIGNATURE}`,
      };
    case 'change.approve':
      return {
        subject: `Изменения профиля «${restaurant}» опубликованы`,
        text: `Здравствуйте!\n\nМы проверили изменения профиля «${restaurant}» — они уже на сайте.${comment ? `\n\nКомментарий: ${comment}` : ''}\n\n${SIGNATURE}`,
      };
    case 'change.reject':
      return {
        subject: `Изменения профиля «${restaurant}» не приняты`,
        text: `Здравствуйте!\n\nМы не смогли принять изменения профиля «${restaurant}»: профиль остался прежним.${comment ? `\n\nПричина: ${comment}` : ''}\n\nВы можете отправить исправленный запрос из кабинета: ${CABINET}\n\n${SIGNATURE}`,
      };
  }
}

/** The team's answer to a support request, with the request quoted below. */
export function supportReply(answer: string, request: { message: string; submittedAt?: string | null }): { subject: string; text: string } {
  const when = request.submittedAt ? ` от ${request.submittedAt.slice(0, 10).split('-').reverse().join('.')}` : '';
  const quoted = request.message
    .split('\n')
    .map((l) => `> ${l}`)
    .join('\n');
  return {
    subject: 'Ответ на ваше обращение в Seatiko',
    text: `${answer.trim()}\n\n${SIGNATURE}\n\nВаше обращение${when}:\n${quoted}`,
  };
}
