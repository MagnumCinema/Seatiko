import { api, chisinauDate, newGuest, newOwner, publishedVenue } from './client.js';

// BACKEND_TASKS №74: pay rules, worked shifts, adjustments, the period, the accountant's file.
let venue: Awaited<ReturnType<typeof publishedVenue>>;
let waiter: Awaited<ReturnType<typeof newGuest>>;
let member: any;
const today = chisinauDate(0);
const pay = (path: string) => `/api/v1/restaurant/venues/${venue.venueId}/payroll${path}`;

beforeAll(async () => {
  venue = await publishedVenue();
  waiter = await newGuest('pay-waiter');
  member = (await api('POST', `/api/v1/restaurant/venues/${venue.venueId}/staff/invite`, { token: venue.ownerToken, body: { email: waiter.email } })).body.staff;
});

describe('payroll (№74)', () => {
  it('is for the owner and people with venue.finance only', async () => {
    expect((await api('GET', pay('/rules'), { token: waiter.token })).status).toBe(403);
    expect((await api('GET', pay('/report'), { token: (await newOwner()).token })).status).toBe(403);
    const rates = await api('GET', '/api/v1/payroll/tax-rates', { token: waiter.token });
    expect(rates.body.tax_rates).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'CAS_EMPLOYER', value: 0.24, valid_from: '2026-01-01' }), expect.objectContaining({ code: 'MIN_WAGE_HOUR', value: 37.28 })]));
  });

  it('keeps pay rules within the law', async () => {
    const send = (body: Record<string, unknown>) => api('POST', pay('/rules'), { token: venue.ownerToken, body });
    expect((await send({ role: 'waiter', pay_type: 'HOURLY', rate_mdl: 50, overtime_rate: 1.2 })).body.error).toBe('below_legal_minimum');
    expect((await send({ pay_type: 'HOURLY', rate_mdl: 50 })).body.error).toBe('role_or_staff_required');
    expect((await send({ staff_id: 'staff-missing', pay_type: 'HOURLY', rate_mdl: 50 })).body.error).toBe('staff_not_found');
    const temp = await send({ role: 'cook', pay_type: 'PER_SHIFT', rate_mdl: 500 });
    expect(temp.status, JSON.stringify(temp.body)).toBe(201);
    expect((await api('DELETE', pay(`/rules/${temp.body.rule.id}`), { token: venue.ownerToken })).status).toBe(204);
    const created = await send({ role: 'waiter', pay_type: 'HOURLY', rate_mdl: 50, commission_basis: 'PERSONAL_SALES', commission_pct: 3, valid_from: '2026-01-01' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.rule).toMatchObject({ role: 'waiter', pay_type: 'HOURLY', rate_mdl: 50, commission_pct: 3, overtime_rate: 1.5, night_bonus: 0.5, holiday_rate: 2 });
    const list = await api('GET', pay('/rules'), { token: venue.ownerToken });
    expect(list.body.rules.map((r: any) => r.id)).toEqual([created.body.rule.id]);
    expect(list.body.legal_minimum).toEqual({ overtimeRate: 1.5, nightBonus: 0.5, holidayRate: 2 });
  });

  it('pays worked hours, bonuses and the employer CAS, closes the period and exports it', async () => {
    const shift = (await api('POST', `/api/v1/restaurant/venues/${venue.venueId}/shifts`, { token: venue.ownerToken, body: { staff_id: member.id, date: today, start_time: '00:30', end_time: '00:00' } })).body.shift;
    expect(shift?.id).toBeTruthy();
    const planned = await api('POST', pay('/shifts/worked-as-planned'), { token: venue.ownerToken, query: { from: today, to: today } });
    expect(planned.body).toEqual({ marked: 0 }); // only days before today are marked as planned
    const worked = await api('PUT', pay(`/shifts/${shift.id}/worked`), { token: venue.ownerToken, body: { start: '00:30', end: '05:00' } });
    expect(worked.status, JSON.stringify(worked.body)).toBe(200);
    expect(worked.body).toEqual({ shift_id: shift.id, worked_start: '00:30', worked_end: '05:00' });

    const add = (body: Record<string, unknown>) => api('POST', pay('/adjustments'), { token: venue.ownerToken, body: { staff_id: member.id, day: today, ...body } });
    expect((await add({ kind: 'FINE', amount_mdl: 100, reason: 'опоздал' })).body.error).toBe('invalid_kind');
    expect((await add({ kind: 'BONUS', amount_mdl: -5, reason: 'минус' })).body.error).toBe('invalid_amount');
    expect((await add({ kind: 'BONUS', amount_mdl: 100, reason: 'x' })).body.error).toBe('reason_required');
    const bonus = await add({ kind: 'BONUS', amount_mdl: 100, reason: 'Помог с банкетом' });
    expect(bonus.status, JSON.stringify(bonus.body)).toBe(201);
    const extra = await add({ kind: 'ADVANCE', amount_mdl: 50, reason: 'Аванс наличными' });
    expect((await api('DELETE', pay(`/adjustments/${extra.body.adjustment.id}`), { token: venue.ownerToken })).status).toBe(204);
    expect((await api('GET', pay('/adjustments'), { token: venue.ownerToken, query: { from: today, to: today } })).body.adjustments).toHaveLength(1);

    expect((await api('PUT', pay(`/revenue/${today}`), { token: venue.ownerToken, body: { amount_mdl: 1000, note: 'касса Poster' } })).status).toBe(200);
    expect((await api('GET', pay('/revenue'), { token: venue.ownerToken, query: { from: today, to: today } })).body.days).toEqual([{ day: today, amount_mdl: 1000, note: 'касса Poster' }]);

    const report = await api('GET', pay('/report'), { token: venue.ownerToken, query: { from: today, to: today } });
    expect(report.status, JSON.stringify(report.body)).toBe(200);
    const line = report.body.lines.find((l: any) => l.staff_id === member.id);
    // 4.5 h × 50 MDL + 100 MDL bonus; CAS 24% on top.
    expect(line).toMatchObject({ shifts: 1, hours: 4.5, base: 225, bonus: 100, gross: 325, cas_employer: 78, employer_cost: 403, warnings: [] });
    expect(report.body.finance).toMatchObject({ revenue: 1000, revenue_manual: 1000, labor_cost: 403, labor_pct: 0.403, revenue_per_labor_hour: 222.22 });
    expect(report.body.timesheet.find((t: any) => t.staff_id === member.id).hours_by_day).toEqual({ [today]: 4.5 });

    const created = await api('POST', pay('/periods'), { token: venue.ownerToken, query: { from: today, to: today } });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.period.id;
    expect((await api('POST', pay('/periods'), { token: venue.ownerToken, query: { from: today, to: today } })).body.error).toBe('period_overlaps');
    expect((await api('GET', pay(`/periods/${id}/export`), { token: venue.ownerToken })).body.error).toBe('period_not_locked');
    expect((await api('POST', pay(`/periods/${id}/lock`), { token: venue.ownerToken })).body.period.status).toBe('LOCKED');
    expect((await add({ kind: 'BONUS', amount_mdl: 10, reason: 'После закрытия' })).body.error).toBe('period_closed');
    expect((await api('DELETE', pay(`/shifts/${shift.id}/worked`), { token: venue.ownerToken })).body.error).toBe('period_closed');
    expect((await api('POST', pay(`/periods/${id}/unlock`), { token: venue.ownerToken })).body.period.status).toBe('DRAFT');
    expect((await api('DELETE', pay(`/shifts/${shift.id}/worked`), { token: venue.ownerToken })).status).toBe(204);
    await api('PUT', pay(`/shifts/${shift.id}/worked`), { token: venue.ownerToken, body: { start: '00:30', end: '05:00' } });
    await api('POST', pay(`/periods/${id}/lock`), { token: venue.ownerToken });

    const file = await api('GET', pay(`/periods/${id}/export`), { token: venue.ownerToken, query: { kind: 'accruals' } });
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toContain('text/csv');
    expect(String(file.body)).toContain('Управленческий расчёт Seatiko, не расчётная ведомость.');
    expect(String(file.body)).toContain(';4,5;225;0;100;0;0;325;0;0;325;78;403');
    expect(String((await api('GET', pay(`/periods/${id}/export`), { token: venue.ownerToken, query: { kind: 'timesheet' } })).body)).toContain('Всего часов');
    const listed = await api('GET', pay('/periods'), { token: venue.ownerToken });
    expect(listed.body.periods[0]).toMatchObject({ id, status: 'EXPORTED', export_count: 2 });
    expect((await api('GET', pay(`/periods/${id}`), { token: venue.ownerToken })).body.report.summary).toMatchObject({ gross: 325, employer_cost: 403 });
    expect((await api('POST', pay(`/periods/${id}/unlock`), { token: venue.ownerToken })).body.error).toBe('period_exported');

    // The waiter sees their own sheet of closed periods, without what the employer pays on top.
    const mine = await api('GET', '/api/v1/staff/payroll', { token: waiter.token, query: { venue_id: venue.venueId } });
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    expect(mine.body.payslips).toHaveLength(1);
    expect(mine.body.payslips[0].line).toMatchObject({ hours: 4.5, gross: 325 });
    expect(mine.body.payslips[0].line.cas_employer).toBeUndefined();
    expect((await api('GET', '/api/v1/staff/payroll', { token: (await newGuest('pay-stranger')).token, query: { venue_id: venue.venueId } })).status).toBe(403);
  });
});
