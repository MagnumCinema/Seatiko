// The invitation email (BACKEND_TASKS №15): in the invited person's language when they have an
// account, else in the inviting owner's. The link leads to a page where they accept or decline.

export type MailLocale = 'ru' | 'ro' | 'en';
export const mailLocale = (raw: string | null | undefined): MailLocale => (raw === 'ro' || raw === 'en' ? raw : 'ru');

/** "10.12.2026" in the venue's time zone. */
const day = (at: Date, timeZone: string) => new Intl.DateTimeFormat('ru-RU', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric' }).format(at);

export function inviteMail(locale: MailLocale, p: { venue: string; inviter: string; link: string; expiresAt: Date; timeZone: string }): { subject: string; text: string } {
  const until = day(p.expiresAt, p.timeZone);
  switch (locale) {
    case 'ro':
      return {
        subject: `Invitație în echipa „${p.venue}” pe Seatiko`,
        text: [
          'Bună ziua!',
          '',
          `${p.inviter ? `${p.inviter} vă invită` : 'Sunteți invitat(ă)'} în echipa „${p.venue}” pe Seatiko.`,
          '',
          'Pentru a accepta sau a refuza invitația, deschideți linkul:',
          p.link,
          '',
          `Linkul este valabil până la ${until}. Dacă nu așteptați acest e-mail, ștergeți-l.`,
        ].join('\n'),
      };
    case 'en':
      return {
        subject: `Invitation to join ${p.venue} on Seatiko`,
        text: [
          'Hello!',
          '',
          `${p.inviter ? `${p.inviter} invites you` : 'You are invited'} to join the team of ${p.venue} on Seatiko.`,
          '',
          'To accept or decline the invitation, open the link:',
          p.link,
          '',
          `The link works until ${until}. If you did not expect this email, just delete it.`,
        ].join('\n'),
      };
    default:
      return {
        subject: `Приглашение в команду «${p.venue}» в Seatiko`,
        text: [
          'Здравствуйте!',
          '',
          `${p.inviter ? `${p.inviter} приглашает вас` : 'Вас пригласили'} в команду «${p.venue}» в Seatiko.`,
          '',
          'Чтобы принять или отклонить приглашение, откройте ссылку:',
          p.link,
          '',
          `Ссылка действует до ${until}. Если вы не ждали этого письма, просто удалите его.`,
        ].join('\n'),
      };
  }
}
