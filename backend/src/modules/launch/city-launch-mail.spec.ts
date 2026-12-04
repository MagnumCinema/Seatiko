import { cityLaunchMail } from './city-launch-mail.js';

const name = { ru: 'Кишинёв', en: 'Chișinău', ro: 'Chișinău' };

describe('cityLaunchMail', () => {
  it('defaults to Russian and names the city in that language', () => {
    const mail = cityLaunchMail({ name, siteUrl: 'https://seatiko.test', unsubUrl: 'https://seatiko.test/u' });
    expect(mail.subject).toBe('Seatiko уже в городе Кишинёв');
    expect(mail.text).toContain('https://seatiko.test');
    expect(mail.text).toContain('https://seatiko.test/u');
  });

  it('uses English and Romanian copy for those locales', () => {
    expect(cityLaunchMail({ locale: 'en', name, siteUrl: 'https://s', unsubUrl: 'https://u' }).subject).toBe('Seatiko is live in Chișinău');
    expect(cityLaunchMail({ locale: 'ro', name, siteUrl: 'https://s', unsubUrl: 'https://u' }).subject).toBe('Seatiko este disponibil în Chișinău');
  });
});
