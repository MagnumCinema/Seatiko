import { describe, expect, it } from 'vitest';
import {
  applyOrder,
  categoryKey,
  dishError,
  mergeText,
  missingTranslations,
  nextOpening,
  orderMenu,
  placeAtEnd,
  renumber,
  resolveLang,
  stopUntil,
  textIn,
  validImageUrl,
  withFallback,
} from './menu-rules.js';

const t = (ru: string, en = '', ro = '') => ({ ru, en, ro });
const dish = (id: string, category: string, position: number) => ({ id, category: t(category), position });

describe('languages (№24)', () => {
  it('a patch changes only the languages it names', () => {
    expect(mergeText(t('Суп', 'Soup', 'Supă'), { en: ' Broth ' })).toEqual(t('Суп', 'Broth', 'Supă'));
    expect(mergeText(t('Суп', 'Soup', 'Supă'), { ro: '' })).toEqual(t('Суп', 'Soup', ''));
    expect(mergeText(null, undefined)).toEqual(t(''));
  });

  it('missing translations are empty languages of the name or of a description', () => {
    expect(missingTranslations({ name: t('Суп', 'Soup', 'Supă'), description: t('') })).toEqual([]);
    expect(missingTranslations({ name: t('Суп', '', 'Supă'), description: t('') })).toEqual(['en']);
    expect(missingTranslations({ name: t('Суп', 'Soup', 'Supă'), description: t('Горячий', '', 'Cald') })).toEqual(['en']);
  });

  it('falls back to Russian, then any language', () => {
    expect(textIn(t('Суп', '', 'Supă'), 'en')).toBe('Суп');
    expect(textIn(t('', 'Soup', ''), 'ro')).toBe('Soup');
    expect(withFallback(t('Суп', '', 'Supă'))).toEqual(t('Суп', 'Суп', 'Supă'));
  });

  it('picks ?lang=, then Accept-Language by weight, then Russian', () => {
    expect(resolveLang('ro', 'en')).toBe('ro');
    expect(resolveLang('de', 'en-US,en;q=0.9')).toBe('en');
    expect(resolveLang(undefined, 'de-DE, ro;q=0.8, en;q=0.9')).toBe('en');
    expect(resolveLang(undefined, 'fr')).toBe('ru');
    expect(resolveLang(undefined, undefined)).toBe('ru');
  });
});

describe('validation (№47, №26)', () => {
  const ok = { category: t('Супы'), name: t('Борщ'), description: t(''), ingredients: null, allergens: ['milk'], price: 50, weightG: 300, volumeMl: 0, imageUrl: '', tags: ['popular'] };

  it('accepts a normal dish', () => {
    expect(dishError(ok)).toBeNull();
  });

  it.each([
    [{ name: t('') }, 'name_required'],
    [{ name: t('x'.repeat(121)) }, 'name_too_long'],
    [{ category: t(' ') }, 'category_required'],
    [{ price: 0 }, 'invalid_price'],
    [{ price: 100_001 }, 'invalid_price'],
    [{ weightG: -1 }, 'invalid_portion'],
    [{ volumeMl: 10_001 }, 'invalid_portion'],
    [{ allergens: ['peanut-butter'] }, 'invalid_allergen'],
    [{ description: t('x'.repeat(1001)) }, 'description_too_long'],
    [{ imageUrl: 'http://example.com/a.jpg' }, 'invalid_image_url'],
    [{ imageUrl: 'javascript:alert(1)' }, 'invalid_image_url'],
  ])('rejects %j', (patch, code) => {
    expect(dishError({ ...ok, ...patch })).toBe(code);
  });

  it('allows https links, /uploads/ and our own media', () => {
    expect(validImageUrl('https://images.example.com/a.jpg')).toBe(true);
    expect(validImageUrl('/uploads/menu/a.jpg')).toBe(true);
    expect(validImageUrl('/media/menu/a.jpg')).toBe(false);
    expect(validImageUrl('/media/menu/a.jpg', (u) => u.startsWith('/media/'))).toBe(true);
  });
});

describe('order (№46)', () => {
  it('keeps each category one block in the order of its first dish; unplaced dishes go last', () => {
    const items = [dish('a', 'Супы', 2), dish('b', 'Салаты', 1), dish('c', 'Супы', 0), dish('d', 'Салаты', 3)];
    expect(orderMenu(items).map((i) => i.id)).toEqual(['b', 'd', 'a', 'c']);
  });

  it('a new dish goes to the end of its category, a new category last', () => {
    const menu = orderMenu([dish('a', 'Супы', 1), dish('b', 'Супы', 2), dish('c', 'Салаты', 3)]);
    expect(placeAtEnd(menu, dish('n', 'Супы', 0)).map((i) => i.id)).toEqual(['a', 'b', 'n', 'c']);
    expect(placeAtEnd(menu, dish('n', 'Десерты', 0)).map((i) => i.id)).toEqual(['a', 'b', 'c', 'n']);
    expect(renumber(placeAtEnd(menu, dish('n', 'Супы', 0)))).toEqual(new Map([['n', 3], ['c', 4]]));
  });

  it('applies the order of categories and dishes, moving a dish listed under another category', () => {
    const menu = [dish('a', 'Супы', 1), dish('b', 'Супы', 2), dish('c', 'Салаты', 3), dish('d', 'Салаты', 4), dish('e', 'Десерты', 5)];
    const result = applyOrder(menu, [
      { key: 'Салаты', item_ids: ['d', 'c', 'a'] },
      { key: 'Супы', item_ids: [] },
    ]);
    if ('error' in result) throw new Error(result.error);
    expect(result.ordered.map((i) => i.id)).toEqual(['d', 'c', 'a', 'b', 'e']);
    expect(result.ordered.find((i) => i.id === 'a')?.moveTo).toEqual(t('Салаты'));
    expect(result.ordered.map((i) => categoryKey(i.category))).toEqual(['Салаты', 'Салаты', 'Салаты', 'Супы', 'Десерты']);
  });

  it('rejects unknown and repeated categories and dishes', () => {
    const menu = [dish('a', 'Супы', 1)];
    expect(applyOrder(menu, [{ key: 'Нет', item_ids: [] }])).toEqual({ error: 'category_not_found' });
    expect(applyOrder(menu, [{ key: 'Супы', item_ids: ['x'] }])).toEqual({ error: 'item_not_found' });
    expect(applyOrder(menu, [{ key: 'Супы', item_ids: ['a', 'a'] }])).toEqual({ error: 'duplicate_item' });
    expect(applyOrder(menu, [{ key: 'Супы', item_ids: [] }, { key: 'Супы', item_ids: [] }])).toEqual({ error: 'duplicate_category' });
  });
});

describe('stop list (№48)', () => {
  // 2026-12-03 is a Thursday; Chisinau is UTC+2 in December.
  const at = (iso: string) => new Date(iso);

  it('end of day = the next opening of the venue', () => {
    // Open now (12:00 local) → tomorrow 10:00.
    expect(nextOpening('10:00–23:00', at('2026-12-03T10:00:00Z')).toISOString()).toBe('2026-12-04T08:00:00.000Z');
    // Before opening (08:00 local) → today 10:00.
    expect(nextOpening('10:00–23:00', at('2026-12-03T06:00:00Z')).toISOString()).toBe('2026-12-03T08:00:00.000Z');
    // Friday a day off → Saturday 11:00.
    expect(nextOpening('Пн–Чт 10:00–23:00, Пт выходной, Сб–Вс 11:00–22:00', at('2026-12-03T10:00:00Z')).toISOString()).toBe('2026-12-05T09:00:00.000Z');
    // No hours: the default 10:00.
    expect(nextOpening('', at('2026-12-03T10:00:00Z')).toISOString()).toBe('2026-12-04T08:00:00.000Z');
  });

  it('until: end_of_day, a future time within 14 days, or by hand', () => {
    const now = at('2026-12-03T10:00:00Z');
    expect(stopUntil(undefined, now, '')).toEqual({ at: null });
    expect(stopUntil(null, now, '')).toEqual({ at: null });
    expect(stopUntil('end_of_day', now, '10:00–23:00')).toEqual({ at: at('2026-12-04T08:00:00Z') });
    expect(stopUntil('2026-12-03T15:30:00+02:00', now, '')).toEqual({ at: at('2026-12-03T13:30:00Z') });
    expect(stopUntil('2026-12-03T09:00:00Z', now, '')).toEqual({ error: 'invalid_until' });
    expect(stopUntil('2026-12-30T09:00:00Z', now, '')).toEqual({ error: 'invalid_until' });
    expect(stopUntil('tomorrow', now, '')).toEqual({ error: 'invalid_until' });
  });
});
