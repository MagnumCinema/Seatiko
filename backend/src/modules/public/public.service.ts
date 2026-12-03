import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, avg, count, eq, gt, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.module.js';
import { tables, venues } from '../../database/schema/index.js';
import { CrmService } from '../crm/crm.service.js';
import { OpenPlacesService } from '../open-places/open-places.service.js';

type StatsCache = { at: number; body: Record<string, unknown> };
type StatusCache = { at: number; body: PublicStatus };

export type PublicStatus = {
  status: 'ok' | 'degraded' | 'down';
  services: { api: 'ok' | 'degraded' | 'down'; booking: 'ok' | 'degraded' | 'down'; map: 'ok' | 'degraded' | 'down'; notifications: 'ok' | 'degraded' | 'down' };
};

const STATS_TTL_MS = 3 * 60_000;
const STATUS_TTL_MS = 45_000;

/** Public platform stats and service status for the home page and footer (BACKEND_TASKS №57, №59). */
@Injectable()
export class PublicService {
  private statsCache: StatsCache | null = null;
  private statusCache: StatusCache | null = null;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly crm: CrmService,
    private readonly openPlaces: OpenPlacesService,
  ) {}

  async stats(): Promise<Record<string, unknown>> {
    const now = Date.now();
    if (this.statsCache && now - this.statsCache.at < STATS_TTL_MS) return this.statsCache.body;

    const [ratingRow] = await this.db
      .select({ avg: avg(venues.rating), n: count() })
      .from(venues)
      .where(and(gt(venues.rating, 0), gt(venues.reviewCount, 0)));

    const byCity = await this.db
      .select({ cityId: venues.cityId, n: count() })
      .from(venues)
      .groupBy(venues.cityId);

    const bookable = await this.db
      .selectDistinct({ id: tables.venueId })
      .from(tables)
      .innerJoin(venues, eq(venues.id, tables.venueId))
      .where(and(sql`${tables.seats} > 0`, eq(venues.bookingPaused, false)));

    const publishedByCity = Object.fromEntries(byCity.map((r) => [r.cityId, Number(r.n)]));
    const publishedTotal = byCity.reduce((s, r) => s + Number(r.n), 0);
    const avgRating = ratingRow?.avg != null ? Math.round(Number(ratingRow.avg) * 10) / 10 : undefined;

    const body = {
      // Pilot metrics (repeat visits, no-show change) wait for reports №45 — omit until then.
      ...(avgRating !== undefined && Number(ratingRow?.n) > 0 ? { average_rating: avgRating } : {}),
      published_venues: publishedTotal,
      published_venues_by_city: publishedByCity,
      bookable_venues: bookable.length,
    };
    this.statsCache = { at: now, body };
    return body;
  }

  async status(): Promise<PublicStatus> {
    const now = Date.now();
    if (this.statusCache && now - this.statusCache.at < STATUS_TTL_MS) return this.statusCache.body;

    let dbOk = false;
    try {
      await this.db.execute(sql`select 1`);
      dbOk = true;
    } catch {
      dbOk = false;
    }

    const crm = this.crm.status();
    const crmDegraded = this.crm.enabled && !crm.healthy;
    let mapOk = true;
    try {
      await this.openPlaces.lastUpdated();
    } catch {
      mapOk = false;
    }

    // Notifications: in-app table is reachable when the DB is; push providers are not wired yet.
    const services = {
      api: (dbOk ? 'ok' : 'down') as 'ok' | 'down',
      booking: (dbOk ? (crmDegraded ? 'degraded' : 'ok') : 'down') as 'ok' | 'degraded' | 'down',
      map: (dbOk ? (mapOk ? 'ok' : 'degraded') : 'down') as 'ok' | 'degraded' | 'down',
      notifications: (dbOk ? 'ok' : 'down') as 'ok' | 'down',
    };
    const values = Object.values(services);
    const status: PublicStatus['status'] = values.includes('down') ? 'down' : values.includes('degraded') ? 'degraded' : 'ok';
    const body: PublicStatus = { status, services };
    this.statusCache = { at: now, body };
    return body;
  }
}
