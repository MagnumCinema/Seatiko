import { editLocalized } from './projection.js';

describe('editLocalized: a CRM edit changes only the language the CRM shows', () => {
  it('keeps the other translations', () => {
    expect(editLocalized({ ru: 'Сад', ro: 'Grădina', en: 'Garden' }, 'Новый сад')).toEqual({ ru: 'Новый сад', ro: 'Grădina', en: 'Garden' });
    expect(editLocalized({ ru: ' ', ro: 'Grădina', en: 'Garden' }, 'Livada')).toEqual({ ru: ' ', ro: 'Livada', en: 'Garden' });
  });

  it('fills every language when there was no text', () => {
    expect(editLocalized({ ru: '', ro: '', en: '' }, 'Cafe')).toEqual({ ru: 'Cafe', ro: 'Cafe', en: 'Cafe' });
  });
});
