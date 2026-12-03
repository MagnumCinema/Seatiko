import { Controller, Get, Header, Headers, Param, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../../core/auth/auth.decorators.js';
import { badRequest } from '../../core/errors/domain-error.js';
import { VENUE_TIME_ZONE, venueLocalTime } from '../../core/time/time.js';
import { DEFAULT_CITY_ID } from '../../database/reference/cities.js';
import { resolveLang } from '../menu/domain/menu-rules.js';
import { CatalogService } from './catalog.service.js';
import { DEFAULT_AVAILABILITY_WINDOW_MIN } from './domain/availability.js';

const MAX_DAYS_OUT = 90;
/** Longest range of days the calendar and the board answer at once. */
const MAX_RANGE_DAYS = 62;

/** A YYYY-MM-DD calendar date, or 400 invalid_date. */
function parseDate(raw: string): { year: number; month: number; day: number; iso: string } {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(raw);
  const [y, mo, d] = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (!m || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) throw badRequest('invalid_date');
  return { year: y, month: mo, day: d, iso: raw };
}

/** Venue days from `from` (default today) to `to` (default from + 6), at most MAX_RANGE_DAYS, else 400 invalid_range. */
function dateRange(from?: string, to?: string): Array<{ year: number; month: number; day: number; iso: string }> {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: VENUE_TIME_ZONE }).format(new Date());
  const start = parseDate(from || today);
  const startMs = Date.UTC(start.year, start.month - 1, start.day);
  const end = to ? parseDate(to) : undefined;
  const count = end ? Math.round((Date.UTC(end.year, end.month - 1, end.day) - startMs) / 86_400_000) + 1 : 7;
  if (count < 1 || count > MAX_RANGE_DAYS) throw badRequest('invalid_range');
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(startMs + i * 86_400_000);
    return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), iso: d.toISOString().slice(0, 10) };
  });
}

const RFC3339 = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/i;

/** Optional integer query param in [min, max], else the error code (as intQuery in Go). */
function intParam(raw: string | undefined, def: number, min: number, max: number, code: string): number {
  if (raw === undefined || raw === '') return def;
  if (!/^[+-]?\d+$/.test(raw)) throw badRequest(code);
  const n = Number(raw);
  if (n < min || n > max) throw badRequest(code);
  return n;
}

/** Public catalog, same routes and bodies as the Go API. */
@Public()
@Controller('api/v1')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('cities')
  async cities() {
    return { cities: await this.catalog.listCities() };
  }

  @Get('venues')
  async venues(@Query() q: Record<string, string | undefined>) {
    const cityId = q.city_id || DEFAULT_CITY_ID;
    // BACKEND_TASKS №73: filters / sort / cursor pages. Legacy callers with only city_id keep the full list.
    const hasCatalogQuery = ['q', 'free', 'open_now', 'min_rating', 'cuisine', 'price_level', 'sort', 'limit', 'cursor', 'bounds'].some(
      (k) => q[k] !== undefined && q[k] !== '',
    );
    if (!hasCatalogQuery) {
      const { venues } = await this.catalog.listVenues(cityId);
      return { venues };
    }
    const sortRaw = (q.sort || 'recommended').toLowerCase();
    const sortOk = ['recommended', 'rating', 'free_tables', 'check_asc', 'check_desc'].includes(sortRaw);
    if (!sortOk) throw badRequest('invalid_sort');
    const limit = intParam(q.limit, 8, 1, 50, 'invalid_limit');
    let bounds: { south: number; west: number; north: number; east: number } | undefined;
    if (q.bounds) {
      const parts = q.bounds.split(',').map(Number);
      if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n)) || parts[0] >= parts[2] || parts[1] >= parts[3]) {
        throw badRequest('invalid_bounds');
      }
      bounds = { south: parts[0], west: parts[1], north: parts[2], east: parts[3] };
    }
    const cuisine = (q.cuisine ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const free = q.free === undefined || q.free === '' ? undefined : q.free === 'true' || q.free === '1';
    const openNow = q.open_now === undefined || q.open_now === '' ? undefined : q.open_now === 'true' || q.open_now === '1';
    if (free === false && q.free !== undefined && q.free !== '' && q.free !== 'false' && q.free !== '0') throw badRequest('invalid_free');
    if (openNow === false && q.open_now !== undefined && q.open_now !== '' && q.open_now !== 'false' && q.open_now !== '0') throw badRequest('invalid_open_now');
    const minRating = q.min_rating !== undefined && q.min_rating !== '' ? Number(q.min_rating) : undefined;
    if (minRating !== undefined && (!Number.isFinite(minRating) || minRating < 0 || minRating > 5)) throw badRequest('invalid_min_rating');
    const priceLevel = q.price_level !== undefined && q.price_level !== '' ? Number(q.price_level) : undefined;
    if (priceLevel !== undefined && ![1, 2, 3].includes(priceLevel)) throw badRequest('invalid_price_level');
    return this.catalog.listVenues(cityId, {
      q: (q.q ?? '').trim().slice(0, 100) || undefined,
      free: free || undefined,
      openNow: openNow || undefined,
      minRating,
      cuisine: cuisine.length ? cuisine : undefined,
      priceLevel,
      sort: sortRaw as 'recommended' | 'rating' | 'free_tables' | 'check_asc' | 'check_desc',
      limit,
      cursor: q.cursor || undefined,
      bounds,
    });
  }

  @Get('venues/:id')
  async venue(@Param('id') id: string) {
    return { venue: await this.catalog.getVenue(id) };
  }

  @Get('venues/:id/tables')
  tables(@Param('id') id: string) {
    return this.catalog.listTables(id);
  }

  /** The busy board; ?from=&to= (YYYY-MM-DD, venue days, at most 62) limits it to those days (BACKEND_TASKS №65). */
  @Get('venues/:id/schedule')
  async schedule(@Param('id') id: string, @Query('from') from?: string, @Query('to') to?: string) {
    if (!from && !to) return { slots: await this.catalog.schedule(id) };
    const days = dateRange(from, to);
    const first = days[0];
    const last = days.at(-1)!;
    const range = { from: venueLocalTime(first.year, first.month, first.day, 0), until: venueLocalTime(last.year, last.month, last.day, 24 * 60) };
    return { slots: await this.catalog.schedule(id, range) };
  }

  /** Calendar of a venue: [{ date, open, has_free }] for ?from=&to= (default: its booking window), ?guests=, ?duration_min=. */
  @Get('venues/:id/availability/days')
  @Header('Cache-Control', 'no-store')
  async availabilityDays(@Param('id') id: string, @Query() q: Record<string, string | undefined>) {
    const guests = intParam(q.guests, 2, 1, 50, 'invalid_guests');
    const durationMin = intParam(q.duration_min ?? q.duration, 0, 0, 480, 'invalid_duration');
    const days = dateRange(q.from, q.to);
    return { days: await this.catalog.availabilityDays(id, days, guests, durationMin), timezone: VENUE_TIME_ZONE };
  }

  /** ?lang=ru|en|ro or Accept-Language: the language of `display` (BACKEND_TASKS №24). */
  @Get('venues/:id/menu')
  async menu(@Param('id') id: string, @Query('lang') lang: string | undefined, @Headers('accept-language') acceptLanguage: string | undefined, @Res({ passthrough: true }) res: Response) {
    const chosen = resolveLang(lang, acceptLanguage);
    res.setHeader('Content-Language', chosen);
    res.setHeader('Vary', 'Accept-Language');
    return { menu: await this.catalog.listMenu(id, chosen), lang: chosen };
  }

  @Get('venues/:id/waitlist/summary')
  async waitlistSummary(@Param('id') id: string) {
    return { summary: await this.catalog.waitlistSummary(id) };
  }

  @Get('collections')
  async collections() {
    return { collections: await this.catalog.listCollections() };
  }

  /** Venues with a free table for the party around the wanted time. */
  @Get('availability')
  @Header('Cache-Control', 'no-store')
  async availability(@Query() q: Record<string, string | undefined>) {
    const cityParam = q.city_id || DEFAULT_CITY_ID;
    const cityId = cityParam === 'all' ? undefined : (await this.catalog.requireCity(cityParam)).id;
    const guests = intParam(q.guests, 2, 1, 50, 'invalid_guests');
    const durationMin = intParam(q.duration_min, 0, 0, 480, 'invalid_duration');
    const windowMin = intParam(q.window_min, DEFAULT_AVAILABILITY_WINDOW_MIN, 0, 360, 'invalid_window');
    const limit = intParam(q.limit, 4, 1, 12, 'invalid_limit');

    const now = new Date();
    let day = now;
    let target: Date | undefined;
    if (q.at) {
      const at = new Date(q.at);
      if (!RFC3339.test(q.at) || Number.isNaN(at.getTime())) throw badRequest('invalid_at');
      target = at;
      day = at;
    } else if (q.date) {
      const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(q.date);
      const [y, mo, d] = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
      const check = new Date(Date.UTC(y, mo - 1, d));
      if (!m || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) throw badRequest('invalid_date');
      day = venueLocalTime(y, mo, d, 0);
    }
    if (day.getTime() > now.getTime() + MAX_DAYS_OUT * 24 * 3600_000) throw badRequest('date_too_far');

    const { venues, day_window } = await this.catalog.availability(cityId, { day, target, guests, durationMin, windowMin, limit, now });
    return { venues, day_window, timezone: VENUE_TIME_ZONE };
  }
}
