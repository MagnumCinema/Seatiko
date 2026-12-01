import { describe, expect, it } from 'vitest';

import { ownerLetter, supportReply, textToEmailDocument } from 'src/email/templates';

describe('team letters (T4, T6)', () => {
  it('turns text into a TipTap email document', () => {
    expect(textToEmailDocument('Здравствуйте!\n\nСтрока 1\nСтрока 2')).toEqual({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Здравствуйте!' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Строка 1' }, { type: 'hardBreak' }, { type: 'text', text: 'Строка 2' }] },
      ],
    });
    expect(textToEmailDocument('  ')).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] });
  });

  it('writes the owner’s letter for each decision, with the reason where there is one', () => {
    expect(ownerLetter('application.approve', 'Beer Point').subject).toBe('Заявка «Beer Point» одобрена');
    const rejected = ownerLetter('application.reject', 'Beer Point', 'Нет фото зала');
    expect(rejected.subject).toBe('Заявка «Beer Point»: нужны исправления');
    expect(rejected.text).toContain('Причина: Нет фото зала');
    expect(ownerLetter('change.approve', 'Beer Point').text).not.toContain('Комментарий');
    expect(ownerLetter('change.reject', 'Beer Point', 'Фото размыто').text).toContain('Причина: Фото размыто');
  });

  it('quotes the request under the answer', () => {
    const reply = supportReply('Перенесли бронь на 20:00.', { message: 'Можно позже?\nНа час', submittedAt: '2026-12-01T10:00:00Z' });
    expect(reply.text).toBe('Перенесли бронь на 20:00.\n\nКоманда Seatiko\n\nВаше обращение от 01.12.2026:\n> Можно позже?\n> На час');
  });
});
