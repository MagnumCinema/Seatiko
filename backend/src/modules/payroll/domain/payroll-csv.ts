// Files for the accountant (BACKEND_TASKS №74): what Excel opens as is in Moldova — UTF-8 with a BOM,
// ";" between fields, "," in decimals. The first line says it is a management calculation.
import { addDays, dayDiff } from '../../staff-team/domain/shift-rules.js';
import type { PayrollReport } from './payroll-calc.js';

const NOTE = 'Управленческий расчёт Seatiko, не расчётная ведомость. Удержания (CNAM, подоходный налог) считает бухгалтер.';
const PAY_TYPE: Record<string, string> = { HOURLY: 'почасовая', PER_SHIFT: 'за смену', MONTHLY: 'оклад', NONE: 'без оплаты' };

const cell = (v: string | number | null | undefined) => {
  const text = v === null || v === undefined ? '' : typeof v === 'number' ? String(v).replace('.', ',') : v;
  return /[;"\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
const row = (values: Array<string | number | null | undefined>) => values.map(cell).join(';');
const mdl = (bani: number) => Math.round(bani) / 100;
const BOM = '﻿';

export function accrualsCsv(report: PayrollReport, venue: string): string {
  const head = ['Сотрудник', 'Роль', 'Оплата', 'Смен', 'Часов', 'Ставка/оклад, MDL', 'Комиссия, MDL', 'Премии, MDL', 'Снижение премии, MDL', 'Прочее, MDL', 'Начислено (брутто), MDL', 'Аванс, MDL', 'Удержания по закону, MDL', 'К выплате до налогов, MDL', 'CAS работодателя, MDL', 'Стоимость для работодателя, MDL'];
  const lines = report.lines.map((l) =>
    row([l.name, l.role, l.pay_type ? PAY_TYPE[l.pay_type] : '—', l.shifts, l.hours, mdl(l.base), mdl(l.commission), mdl(l.bonus), mdl(l.bonus_reduction), mdl(l.other), mdl(l.gross), mdl(l.advance), mdl(l.legal_deductions), mdl(l.due_before_tax), mdl(l.cas_employer), mdl(l.employer_cost)]),
  );
  const s = report.summary;
  return (
    BOM +
    [
      row([NOTE]),
      row([`${venue}: начисления за ${report.period.from} — ${report.period.to}`]),
      '',
      row(head),
      ...lines,
      row(['Итого', '', '', '', s.hours, '', '', '', '', '', mdl(s.gross), mdl(s.advance), '', mdl(s.due_before_tax), mdl(s.cas_employer), mdl(s.employer_cost)]),
    ].join('\r\n') +
    '\r\n'
  );
}

export function timesheetCsv(report: PayrollReport, venue: string): string {
  const days = Array.from({ length: dayDiff(report.period.from, report.period.to) + 1 }, (_, i) => addDays(report.period.from, i));
  return (
    BOM +
    [
      row([NOTE]),
      row([`${venue}: табель (отработанные часы) за ${report.period.from} — ${report.period.to}`]),
      '',
      row(['Сотрудник', 'Роль', ...days.map((d) => d.slice(8, 10) + '.' + d.slice(5, 7)), 'Всего часов']),
      ...report.timesheet.map((t) => row([t.name, t.role, ...days.map((d) => t.hours_by_day[d] ?? ''), Object.values(t.hours_by_day).reduce((n, h) => n + h, 0)])),
    ].join('\r\n') +
    '\r\n'
  );
}
