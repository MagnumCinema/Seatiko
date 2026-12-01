// Restaurant figures for the team's CRM (TWENTY_PLAN T2), read from the cabinet's period report (№45)
// so the CRM and the owner's "Отчёты" show the same numbers.
import type { VenueReport } from '../../venue-overview/venue-overview.js';

const SOURCE_LABEL: Record<string, string> = { WEB: 'Сайт', APP: 'Приложение', PHONE: 'Телефон', WALK_IN: 'Без брони' };

/** A share (0.186) as a percent with one decimal (18.6); null stays null. */
export const percent = (share: number | null | undefined) => (share === null || share === undefined ? null : Math.round(share * 1000) / 10);

/** "Сайт 62% · Приложение 21%" — sources by share, largest first. */
export function sourceLine(bySource: VenueReport['by_source']): string {
  return [...bySource]
    .sort((a, b) => b.share - a.share)
    .map((s) => `${SOURCE_LABEL[s.source] ?? s.source} ${Math.round(s.share * 100)}%`)
    .join(' · ');
}

/** Company fields from the last-30-days report and the report over today and tomorrow. */
export function companyFigures(last30: VenueReport, near: VenueReport) {
  const s = last30.summary;
  const [today, tomorrow] = near.by_day;
  const r = last30.returning_guests;
  return {
    reservations30d: s.bookings,
    guests30d: s.covers,
    noShowRate30d: percent(s.no_show_rate),
    cancelRate30d: percent(s.cancel_rate),
    avgParty30d: s.avg_party,
    returningGuests30d: r.guests ? percent(r.returning / r.guests) : null,
    bookingsChange30d: percent(last30.changes.bookings),
    orders30d: last30.revenue.orders,
    revenue30dMdl: last30.revenue.total,
    revenueChange30d: percent(last30.revenue.change),
    avgCheckPerGuestMdl: last30.revenue.avg_check_per_guest,
    staffHours30d: last30.team.hours,
    revenuePerStaffHourMdl: last30.revenue.revenue_per_labor_hour,
    bookingSources30d: sourceLine(last30.by_source),
    leadTimeMedianHours: last30.lead_time?.median_hours ?? null,
    sameDayShare30d: percent(last30.lead_time?.same_day_share),
    bookingsToday: today?.bookings ?? 0,
    guestsToday: today?.covers ?? 0,
    bookingsTomorrow: tomorrow?.bookings ?? 0,
    guestsTomorrow: tomorrow?.covers ?? 0,
  };
}

export type CompanyFigures = { [K in keyof ReturnType<typeof companyFigures>]: ReturnType<typeof companyFigures>[K] | null };

/** The figures of a restaurant without a venue yet (an application): nothing happened there. */
export const EMPTY_FIGURES: CompanyFigures = {
  reservations30d: 0,
  guests30d: 0,
  noShowRate30d: null,
  cancelRate30d: null,
  avgParty30d: null,
  returningGuests30d: null,
  bookingsChange30d: null,
  orders30d: 0,
  revenue30dMdl: 0,
  revenueChange30d: null,
  avgCheckPerGuestMdl: null,
  staffHours30d: 0,
  revenuePerStaffHourMdl: null,
  bookingSources30d: '',
  leadTimeMedianHours: null,
  sameDayShare30d: null,
  bookingsToday: 0,
  guestsToday: 0,
  bookingsTomorrow: 0,
  guestsTomorrow: 0,
};

const pad = (n: number) => String(n).padStart(2, '0');

/** The last `count` calendar months up to the one holding `today` (YYYY-MM-DD), oldest first. */
export function monthPeriods(today: string, count = 12): Array<{ key: string; from: string; to: string }> {
  const [y, m] = today.split('-').map(Number);
  return Array.from({ length: count }, (_, i) => {
    const index = y * 12 + (m - 1) - (count - 1 - i);
    const year = Math.floor(index / 12);
    const month = (index % 12) + 1;
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return { key: `${year}-${pad(month)}`, from: `${year}-${pad(month)}-01`, to: `${year}-${pad(month)}-${pad(last)}` };
  });
}

/** One "Месяц ресторана" record. */
export function monthPayload(report: VenueReport, month: { key: string; from: string }, restaurant: string) {
  const s = report.summary;
  return {
    name: `${restaurant} · ${month.key}`,
    month: month.from,
    bookings: s.bookings,
    guests: s.covers,
    noShows: s.no_show,
    cancellations: s.cancelled,
    noShowRate: percent(s.no_show_rate),
    revenueMdl: report.revenue.total,
    orders: report.revenue.orders,
    avgCheckPerGuestMdl: report.revenue.avg_check_per_guest,
    staffHours: report.team.hours,
    revenuePerStaffHourMdl: report.revenue.revenue_per_labor_hour,
  };
}
