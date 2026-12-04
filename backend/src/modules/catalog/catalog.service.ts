import { Injectable } from '@nestjs/common';
import { notFound } from '../../core/errors/domain-error.js';
import { Clock, dbDate, formatTime, venueLocalTime } from '../../core/time/time.js';
import { tableRotation } from './domain/table-rotation.js';
import { DEFAULT_CITY_ID } from '../../database/reference/cities.js';
import type { MenuLang } from '../menu/domain/menu-rules.js';
import { CatalogRepository, type CityRecord, type Db, type TableRecord, type VenueRecord } from './catalog.repository.js';
import { presentCity, presentPublicMenuItem, presentTable, presentVenue, sortMenu, venueFromApplication } from './catalog.presenter.js';
import { type AvailabilityQuery, type AvailabilityTable, estimatedFreeAt, searchAvailability, venueAvailability } from './domain/availability.js';
import { bookingDisabledReason, quotedWaitMinutes, turnoverBuffer, visitMinutes } from './domain/booking-rules.js';
import { type CatalogQuery, matchesCatalog, pageCatalog, sortCatalog } from './domain/catalog-query.js';
import { hoursOnDate } from './domain/opening-hours.js';
import { venueSchedule } from './domain/schedule.js';

const DAY = 24 * 3600_000;

const toAvailabilityTable = (t: TableRecord): AvailabilityTable => ({
  id: t.id,
  venueId: t.venueId,
  number: t.number,
  seats: t.seats,
  status: t.status,
  occupiedSince: t.occupiedSince ? dbDate(t.occupiedSince) : null,
  reservedFor: t.reservedFor ? dbDate(t.reservedFor) : null,
});

/** Public catalog: cities, venues, tables, menus, collections, availability. */
@Injectable()
export class CatalogService {
  constructor(
    private readonly repo: CatalogRepository,
    private readonly clock: Clock,
  ) {}

  async listCities() {
    return (await this.repo.listCities()).map(presentCity);
  }

  /** Raw city rows (bounds, available) for open-places import and other modules. */
  cityRecords(): Promise<CityRecord[]> {
    return this.repo.listCities();
  }

  /** City or 404 city_not_found. */
  async requireCity(id: string) {
    const city = await this.repo.getCity(id);
    if (!city) throw notFound('city_not_found');
    return city;
  }

  /** city_id: default Bălți, "all" for every city. With filters → total + next_cursor (BACKEND_TASKS №73). */
  async listVenues(cityId = DEFAULT_CITY_ID, query?: Omit<CatalogQuery, 'cityId'>) {
    const all = await this.repo.listVenues(cityId === 'all' || !cityId ? undefined : cityId);
    if (!query) return { venues: all.map(presentVenue) };
    const filtered = all.filter((v) => matchesCatalog(v, { ...query, cityId }));
    const sorted = sortCatalog(filtered, query.sort);
    const { page, nextCursor } = pageCatalog(sorted, query.cursor, query.limit);
    return { venues: page.map(presentVenue), total: filtered.length, ...(nextCursor ? { next_cursor: nextCursor } : {}) };
  }

  /** Raw venues for other modules (map, open places). */
  venueRecords(cityId?: string): Promise<VenueRecord[]> {
    return this.repo.listVenues(cityId);
  }

  bookableVenueIds(): Promise<Set<string>> {
    return this.repo.bookableVenueIds();
  }

  /** A venue, or the preview of an owner's application (by application id). */
  async getVenueRecord(id: string): Promise<VenueRecord> {
    const venue = await this.repo.getVenue(id);
    if (venue) return venue;
    const app = await this.repo.getApplication(id);
    if (app?.venueId) {
      const published = await this.repo.getVenue(app.venueId);
      if (published) return published;
    }
    if (app) return venueFromApplication(app);
    throw notFound('venue_not_found');
  }

  /**
   * The published venue behind `id`: a venue id, or the id of the application it was published from
   * (QR codes printed before publication carry the application id, BACKEND_TASKS №27).
   */
  async publishedVenueOf(id: string): Promise<VenueRecord | undefined> {
    const venue = await this.repo.getVenue(id);
    if (venue) return venue;
    const app = await this.repo.getApplication(id);
    return app?.venueId ? this.repo.getVenue(app.venueId) : undefined;
  }

  /** A published venue (not an application preview), or undefined. Inside a transaction pass `tx`. */
  publishedVenue(id: string, tx?: Db): Promise<VenueRecord | undefined> {
    return this.repo.getVenue(id, tx);
  }

  /** Raw dishes by id, stopped ones included (preorders check them line by line). Inside a transaction pass `tx`. */
  menuItemsByIds(ids: string[], tx?: Db) {
    return this.repo.menuItemsByIds(ids, tx);
  }

  /** The public venue card; a venue an admin suspended is gone from the site (BACKEND_TASKS №78). */
  async getVenue(id: string) {
    const venue = await this.getVenueRecord(id);
    if (venue.suspendedAt) throw notFound('venue_not_found');
    return presentVenue(venue);
  }

  /** Published venue only (tables, schedule, menu, waitlist). */
  private async requireVenue(id: string): Promise<VenueRecord> {
    const venue = await this.repo.getVenue(id);
    if (!venue) throw notFound('venue_not_found');
    return venue;
  }

  /**
   * The floor plan guests see: tables with their turn and, for seated ones, when they should be free
   * (`estimated_free_at`, BACKEND_TASKS №62), and the bar / kitchen / entrance layout (№28). An
   * unpublished application's preview shows its draft plan, every table free.
   */
  async listTables(venueId: string) {
    const venue = await this.repo.getVenue(venueId);
    if (!venue) {
      const app = await this.repo.getApplication(venueId);
      if (!app || app.venueId) throw notFound('venue_not_found');
      const tables = [...app.floorTables]
        .sort((a, b) => a.number - b.number)
        .map((t) => ({ id: t.id, venue_id: app.id, number: t.number, seats: t.seats, status: 'FREE', x: t.x, y: t.y, zone: t.zone || 'hall', rotation: tableRotation(app.floorLayout, t.number) }));
      return { tables, floor_layout: app.floorLayout };
    }
    const rows = await this.repo.listTables(venueId);
    const now = this.clock.now();
    const seated = rows.filter((t) => t.status === 'OCCUPIED');
    const upcoming = seated.length ? await this.repo.activeBlocks(seated.map((t) => t.id), now, new Date(now.getTime() + DAY)) : [];
    const visitMs = visitMinutes(venue) * 60_000;
    const tables = rows.map((t) => {
      const base = { ...presentTable(t), rotation: tableRotation(venue.floorLayout, t.number) };
      if (t.status !== 'OCCUPIED') return base;
      const next = upcoming
        .map((b) => (b.tableId === t.id ? dbDate(b.from) : null))
        .filter((d): d is Date => d !== null && d.getTime() > now.getTime())
        .sort((a, b) => a.getTime() - b.getTime())[0];
      const free = estimatedFreeAt(t.occupiedSince ? dbDate(t.occupiedSince) : null, now, visitMs, next);
      return { ...base, estimated_free_at: free ? formatTime(free) : null };
    });
    return { tables, floor_layout: venue.floorLayout };
  }

  /** The guest menu in the owner's order, texts in `lang` with fallbacks (BACKEND_TASKS №24, №46). */
  async listMenu(venueId: string, lang: MenuLang = 'ru') {
    await this.requireVenue(venueId);
    return sortMenu(await this.repo.listMenu(venueId)).map((m) => presentPublicMenuItem(m, lang));
  }

  async listCollections() {
    return (await this.repo.listCollections()).map((c) => ({ id: c.id, slug: c.slug, title: c.title, venue_ids: c.venueIds }));
  }

  async waitlistSummary(venueId: string) {
    const venue = await this.requireVenue(venueId);
    const [waiting, turnover] = await Promise.all([this.repo.waitingCount(venueId), this.repo.turnoverMinutes(venueId)]);
    // What a guest joining now would wait: behind everyone already waiting (BACKEND_TASKS №56).
    return { venue_id: venueId, waiting, quoted_wait_min: quotedWaitMinutes(waiting + 1, venue.freeTables, venue.tableCount, turnover), free_tables: venue.freeTables };
  }

  /**
   * The booking calendar of a venue (BACKEND_TASKS №65): for each local date, whether it opens and
   * whether a table is still free for the party then. Dates outside its booking window are closed.
   */
  async availabilityDays(venueId: string, dates: Array<{ year: number; month: number; day: number; iso: string }>, guests: number, durationMin: number) {
    const venue = await this.requireVenue(venueId);
    const now = this.clock.now();
    const bookable = bookingDisabledReason(venue) === null;
    const tables = bookable ? (await this.repo.listTables(venueId)).map(toAvailabilityTable) : [];
    const first = dates.length ? venueLocalTime(dates[0].year, dates[0].month, dates[0].day, 0) : now;
    const last = dates.length ? venueLocalTime(dates.at(-1)!.year, dates.at(-1)!.month, dates.at(-1)!.day, 0) : now;
    const blocks = (await this.repo.activeBlocks(tables.map((t) => t.id), new Date(first.getTime() - DAY), new Date(last.getTime() + 2 * DAY))).map((b) => ({
      tableId: b.tableId,
      from: dbDate(b.from),
      until: dbDate(b.until),
    }));
    return dates.map((d) => {
      const day = venueLocalTime(d.year, d.month, d.day, 12 * 60);
      const open = hoursOnDate(venue, d) !== null;
      const free =
        open &&
        bookable &&
        venueAvailability(venue, tables, blocks, { day, guests, durationMin, windowMin: 0, limit: 1, now }).result.slots.length > 0;
      return { date: d.iso, open, has_free: free };
    });
  }

  async schedule(venueId: string, range?: { from: Date; until: Date }) {
    const venue = await this.requireVenue(venueId);
    const [reservations, tables] = await Promise.all([this.repo.scheduleReservations(venueId, range?.from, range?.until), this.repo.listTables(venueId)]);
    const visit = visitMinutes(venue);
    return venueSchedule(
      reservations.map((r) => ({
        id: r.id,
        tableId: r.tableId,
        tableNumber: r.tableNumber ?? 0,
        reservedFor: dbDate(r.reservedFor),
        expectedArrival: r.expectedArrival ? dbDate(r.expectedArrival) : null,
        durationMin: r.durationMin > 0 ? r.durationMin : visit,
      })),
      tables.map(toAvailabilityTable),
      visit,
      this.clock.now(),
      turnoverBuffer(venue),
    );
  }

  /**
   * Free starts across a city's venues (cityId undefined = all cities).
   * Each row carries card fields for /book and unavailable_reason / day_hours
   * (book & discover reviews); the response also has the city's day_window.
   */
  async availability(cityId: string | undefined, q: Omit<AvailabilityQuery, 'now'> & { now?: Date }) {
    const now = q.now ?? this.clock.now();
    // Venues whose owner paused online booking are not offered.
    const venues = (await this.repo.listVenues(cityId)).filter((v) => !v.bookingPaused);
    const tables = await this.repo.listTablesOf(venues.map((v) => v.id));
    // Bookings around the wanted day (a day either side covers late closings and long visits).
    const blocks = await this.repo.activeBlocks(tables.map((t) => t.id), new Date(q.day.getTime() - DAY), new Date(q.day.getTime() + 2 * DAY));
    const results = searchAvailability(
      venues,
      tables.map(toAvailabilityTable),
      blocks.map((b) => ({ tableId: b.tableId, from: dbDate(b.from), until: dbDate(b.until) })),
      { ...q, now },
    );
    const byId = new Map(venues.map((v) => [v.id, v]));
    let openMin = Infinity;
    let closeMin = -Infinity;
    const enriched = results.map((r) => {
      const v = byId.get(r.venue_id);
      if (r.day_hours) {
        openMin = Math.min(openMin, r.day_hours.open_min);
        closeMin = Math.max(closeMin, r.day_hours.close_min);
      }
      if (!v) return r;
      return {
        ...r,
        // Card fields so /book does not need a second GET /venues round-trip.
        name: v.name,
        address: v.address,
        cuisine: v.cuisine,
        rating: v.rating,
        image_url: v.imageUrl,
        photo_urls: v.photoUrls,
        price_level: v.priceLevel,
        average_check: v.averageCheck,
        free_tables: v.freeTables,
        open_now: v.openNow,
        hours_text: v.hoursText,
        bookable: bookingDisabledReason(v) === null,
      };
    });
    const day_window =
      Number.isFinite(openMin) && closeMin > -Infinity ? { open_min: openMin, close_min: closeMin } : { open_min: 10 * 60, close_min: 23 * 60 };
    return { venues: enriched, day_window };
  }
}
