// A profile change request as the moderators read it in the CRM: one "было → стало" line per field.
import type { ProfileChange } from '../../applications/domain/application-rules.js';

const LABEL: Record<string, string> = {
  name: 'Название',
  description: 'Описание',
  address: 'Адрес',
  cuisine: 'Кухня',
  venue_type: 'Тип заведения',
  phone: 'Телефон',
  email: 'Email',
  website: 'Сайт',
  city: 'Город',
  location: 'Точка на карте',
  price_level: 'Уровень цен',
  average_check: 'Средний чек',
  hours: 'Часы работы',
};

const MAX = 160;

/** A value as one short line: Russian text first, lists joined, the map point as "lat, lng". */
export function valueText(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (Array.isArray(v)) return v.length ? v.map(valueText).join(', ') : '—';
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o.lat === 'number' && typeof o.lng === 'number') return `${o.lat.toFixed(5)}, ${o.lng.toFixed(5)}`;
    const text = [o.ru, o.ro, o.en].find((x) => typeof x === 'string' && x.trim());
    return text ? valueText(text) : '—';
  }
  const s = (typeof v === 'string' ? v : JSON.stringify(v)).replace(/\s+/g, ' ').trim();
  return s.length > MAX ? `${s.slice(0, MAX - 1)}…` : s;
}

/** Field lines, then photos as counts (the links are in their own fields). */
export function changeText(changes: ProfileChange[]): string {
  const lines = changes.filter((c) => c.field !== 'photos').map((c) => `${LABEL[c.field] ?? c.field}: ${valueText(c.before)} → ${valueText(c.after)}`);
  const added = changes.filter((c) => c.field === 'photos' && c.after).length;
  const removed = changes.filter((c) => c.field === 'photos' && c.before).length;
  if (added || removed) lines.push(`Фото: ${[added && `+${added}`, removed && `−${removed}`].filter(Boolean).join(' / ')}`);
  return lines.join('\n');
}
