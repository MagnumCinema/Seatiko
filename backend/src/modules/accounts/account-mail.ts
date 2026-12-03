// Texts of the account emails in the three site languages. Plain text: one link per line,
// so every mail client makes it clickable.

export type MailLocale = 'ru' | 'en' | 'ro';
const pick = (locale?: string): MailLocale => (locale === 'en' || locale === 'ro' ? locale : 'ru');

const RESET = {
  ru: {
    subject: 'Seatiko: сброс пароля',
    body: (name: string, link: string) =>
      `Здравствуйте${name ? `, ${name}` : ''}!\n\nЧтобы задать новый пароль для Seatiko, откройте ссылку (действует 1 час):\n${link}\n\nЕсли вы не запрашивали сброс, просто проигнорируйте это письмо: пароль останется прежним.`,
  },
  en: {
    subject: 'Seatiko: reset your password',
    body: (name: string, link: string) =>
      `Hello${name ? `, ${name}` : ''}!\n\nTo set a new Seatiko password, open this link (valid for 1 hour):\n${link}\n\nIf you did not ask for a reset, ignore this email: your password stays the same.`,
  },
  ro: {
    subject: 'Seatiko: resetarea parolei',
    body: (name: string, link: string) =>
      `Bună ziua${name ? `, ${name}` : ''}!\n\nPentru a seta o parolă nouă în Seatiko, deschideți linkul (valabil 1 oră):\n${link}\n\nDacă nu ați cerut resetarea, ignorați acest e-mail: parola rămâne aceeași.`,
  },
};

const VERIFY = {
  ru: {
    subject: 'Seatiko: подтвердите email',
    body: (name: string, link: string) =>
      `Здравствуйте${name ? `, ${name}` : ''}!\n\nПодтвердите, что это ваш адрес, чтобы отправить заведение на проверку Seatiko. Ссылка действует 24 часа:\n${link}\n\nЕсли вы не регистрировались в Seatiko, проигнорируйте это письмо.`,
  },
  en: {
    subject: 'Seatiko: confirm your email',
    body: (name: string, link: string) =>
      `Hello${name ? `, ${name}` : ''}!\n\nConfirm this is your address to send your venue to Seatiko for review. The link is valid for 24 hours:\n${link}\n\nIf you did not sign up for Seatiko, ignore this email.`,
  },
  ro: {
    subject: 'Seatiko: confirmați e-mailul',
    body: (name: string, link: string) =>
      `Bună ziua${name ? `, ${name}` : ''}!\n\nConfirmați că aceasta este adresa dvs. pentru a trimite localul la verificarea Seatiko. Linkul este valabil 24 de ore:\n${link}\n\nDacă nu v-ați înregistrat în Seatiko, ignorați acest e-mail.`,
  },
};

export function passwordResetMail(locale: string | undefined, name: string, link: string) {
  const t = RESET[pick(locale)];
  return { subject: t.subject, text: t.body(name, link) };
}

export function verificationMail(locale: string | undefined, name: string, link: string) {
  const t = VERIFY[pick(locale)];
  return { subject: t.subject, text: t.body(name, link) };
}

/** `${site}/path?token=…`, whatever the site URL ends with. */
export function siteLink(site: string, path: string, token: string): string {
  return `${site.replace(/\/+$/, '')}${path}?token=${encodeURIComponent(token)}`;
}
