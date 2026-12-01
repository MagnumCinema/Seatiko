// Twenty CRM REST client, ported from internal/crm/client.go. The CRM's objects, fields, kanban and
// dashboard belong to the Seatiko Twenty app (crm-app/, docs/TWENTY_PLAN.md); this client only checks
// they are installed and reads and writes records.

export type TwentyRecord = Record<string, unknown>;
type MetadataField = { id: string; name: string; type: string; isActive?: boolean };
export type MetadataObject = { id: string; nameSingular: string; fields: MetadataField[] };

/** Every field the sync writes, by object, with its Twenty type. The Seatiko Twenty app creates them. */
export const SYNCED_FIELDS: Record<string, Record<string, string>> = {
  person: {
    seatikoUserId: 'TEXT',
    seatikoRole: 'TEXT',
    seatikoLocale: 'TEXT',
    seatikoUpdatedAt: 'DATE_TIME',
    shiftsThisWeek: 'NUMBER',
    hoursThisWeek: 'NUMBER',
    hoursThisMonth: 'NUMBER',
  },
  company: {
    seatikoId: 'TEXT',
    restaurantDescription: 'TEXT',
    cityId: 'TEXT',
    cityName: 'TEXT',
    submittedAt: 'DATE_TIME',
    priceLevel: 'NUMBER',
    photoUrls: 'TEXT',
    venueId: 'TEXT',
    rejectReason: 'TEXT',
    seatikoUpdatedAt: 'DATE_TIME',
    cuisine: 'TEXT',
    openingHours: 'TEXT',
    averageCheckMdl: 'NUMBER',
    restaurantPhones: 'PHONES',
    restaurantEmails: 'EMAILS',
    latitude: 'NUMBER',
    longitude: 'NUMBER',
    restaurantStatus: 'SELECT',
    staffCount: 'NUMBER',
    staffHoursThisWeek: 'NUMBER',
    tablesCount: 'NUMBER',
    seatsCount: 'NUMBER',
    menuItemsCount: 'NUMBER',
    reservations30d: 'NUMBER',
    orders30d: 'NUMBER',
    revenue30dMdl: 'NUMBER',
    // The cabinet's period report (TWENTY_PLAN T2).
    guests30d: 'NUMBER',
    noShowRate30d: 'NUMBER',
    cancelRate30d: 'NUMBER',
    avgParty30d: 'NUMBER',
    returningGuests30d: 'NUMBER',
    bookingsChange30d: 'NUMBER',
    revenueChange30d: 'NUMBER',
    avgCheckPerGuestMdl: 'NUMBER',
    staffHours30d: 'NUMBER',
    revenuePerStaffHourMdl: 'NUMBER',
    bookingSources30d: 'TEXT',
    leadTimeMedianHours: 'NUMBER',
    sameDayShare30d: 'NUMBER',
    bookingsToday: 'NUMBER',
    guestsToday: 'NUMBER',
    bookingsTomorrow: 'NUMBER',
    guestsTomorrow: 'NUMBER',
    pendingChangeRequests: 'NUMBER',
    // Pay module aggregates (BACKEND_TASKS №78), never per person.
    payrollEnabled: 'BOOLEAN',
    staffWithPay: 'NUMBER',
    laborPct30d: 'NUMBER',
    lastClosedPayPeriod: 'DATE',
    payrollExports: 'NUMBER',
  },
  task: { seatikoTaskKey: 'TEXT', seatikoApplicationId: 'TEXT', seatikoAutoResolved: 'BOOLEAN' },
  reservation: {
    seatikoReservationId: 'TEXT',
    seatikoUserId: 'TEXT',
    seatikoVenueId: 'TEXT',
    seatikoTableId: 'TEXT',
    seatikoUpdatedAt: 'DATE_TIME',
    reservedFor: 'DATE_TIME',
    guests: 'NUMBER',
    tableNumber: 'NUMBER',
    guestEmail: 'EMAILS',
    bookingStatus: 'SELECT',
    source: 'SELECT',
    restaurant: 'RELATION',
    guest: 'RELATION',
  },
  staffShift: {
    seatikoShiftId: 'TEXT',
    seatikoUpdatedAt: 'DATE_TIME',
    shiftDate: 'DATE',
    startTime: 'TEXT',
    endTime: 'TEXT',
    hours: 'NUMBER',
    note: 'TEXT',
    reason: 'TEXT',
    roleName: 'TEXT',
    shiftStatus: 'SELECT',
    employee: 'RELATION',
    restaurant: 'RELATION',
  },
  lead: {
    seatikoPlaceId: 'TEXT',
    placeCategory: 'SELECT',
    leadStage: 'SELECT',
    cuisine: 'TEXT',
    placeAddress: 'TEXT',
    phones: 'PHONES',
    website: 'TEXT',
    openingHours: 'TEXT',
    latitude: 'NUMBER',
    longitude: 'NUMBER',
    sources: 'TEXT',
    isPartner: 'BOOLEAN',
    restaurant: 'RELATION',
  },
  supportRequest: {
    seatikoSupportId: 'TEXT',
    topic: 'SELECT',
    supportStatus: 'SELECT',
    message: 'TEXT',
    contactEmail: 'EMAILS',
    contactName: 'TEXT',
    pageUrl: 'TEXT',
    submittedAt: 'DATE_TIME',
    resolvedAt: 'DATE_TIME',
    person: 'RELATION',
    restaurant: 'RELATION',
    reservation: 'RELATION',
  },
  changeRequest: {
    seatikoChangeRequestId: 'TEXT',
    requestStatus: 'SELECT',
    changesText: 'TEXT',
    photosAdded: 'TEXT',
    photosRemoved: 'TEXT',
    submittedAt: 'DATE_TIME',
    reviewedAt: 'DATE_TIME',
    reviewNote: 'TEXT',
    restaurant: 'RELATION',
  },
  venueMonth: {
    seatikoMonthKey: 'TEXT',
    month: 'DATE',
    bookings: 'NUMBER',
    guests: 'NUMBER',
    noShows: 'NUMBER',
    cancellations: 'NUMBER',
    noShowRate: 'NUMBER',
    revenueMdl: 'NUMBER',
    orders: 'NUMBER',
    avgCheckPerGuestMdl: 'NUMBER',
    staffHours: 'NUMBER',
    revenuePerStaffHourMdl: 'NUMBER',
    restaurant: 'RELATION',
  },
  eventRequest: {
    seatikoInquiryId: 'TEXT',
    seatikoUpdatedAt: 'DATE_TIME',
    eventType: 'TEXT',
    guests: 'NUMBER',
    preferredDate: 'DATE_TIME',
    contactMethod: 'TEXT',
    contactName: 'TEXT',
    contactPhone: 'TEXT',
    notes: 'TEXT',
    requestStatus: 'SELECT',
    guest: 'RELATION',
    restaurant: 'RELATION',
  },
};

/** What the CRM lacks for the sync: missing objects, missing or inactive fields, wrong types. */
export function schemaProblems(objects: MetadataObject[]): string[] {
  const byName = new Map(objects.map((o) => [o.nameSingular, o]));
  return Object.entries(SYNCED_FIELDS).flatMap(([objectName, fields]) => {
    const object = byName.get(objectName);
    if (!object) return [objectName];
    return Object.entries(fields).flatMap(([name, type]) => {
      const field = object.fields.find((x) => x.name === name);
      if (!field || field.isActive === false) return [`${objectName}.${name}`];
      return field.type === type ? [] : [`${objectName}.${name} (${field.type}, expected ${type})`];
    });
  });
}

/** Records per batch request (Twenty accepts up to 200). */
export const BATCH_SIZE = 100;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const recordId = (r: TwentyRecord | undefined) => (typeof r?.id === 'string' ? r.id : '');
export const stringField = (r: TwentyRecord | undefined, name: string) => (typeof r?.[name] === 'string' ? (r[name] as string) : '');
export const compositeString = (r: TwentyRecord | undefined, field: string, key: string) => {
  const v = r?.[field] as Record<string, unknown> | undefined;
  return typeof v?.[key] === 'string' ? (v[key] as string) : '';
};

/** One call to Twenty: REST under /rest, metadata GraphQL under /metadata. */
export class TwentyClient {
  private nextAt = 0;
  private readonly gapMs: number;

  /** `perMinute`: requests this client sends at most (Twenty limits an API key to 100 a minute by default). */
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    perMinute = 80,
  ) {
    this.gapMs = Math.ceil(60_000 / Math.max(1, perMinute));
  }

  /** Spaces requests evenly under the rate limit. */
  private async pace(): Promise<void> {
    const now = Date.now();
    const at = Math.max(now, this.nextAt);
    this.nextAt = at + this.gapMs;
    if (at > now) await sleep(at - now);
  }

  /** One call; a rate limit (429) waits for the window and retries, a 5xx or network error retries twice. */
  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      await this.pace();
      let res: Response;
      try {
        res = await fetch(this.baseUrl.replace(/\/+$/, '') + path, {
          method,
          headers: { Authorization: `Bearer ${this.apiKey}`, Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(20_000),
        });
      } catch (error) {
        if (attempt < 2) {
          await sleep(2_000 * (attempt + 1));
          continue;
        }
        throw error;
      }
      if (res.status === 429 && attempt < 3) {
        const retryAfter = Number(res.headers.get('retry-after'));
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 61_000);
        continue;
      }
      if (res.status >= 500 && attempt < 2) {
        await sleep(2_000 * (attempt + 1));
        continue;
      }
      return this.read<T>(res, method, path);
    }
  }

  private async read<T>(res: Response, method: string, path: string): Promise<T> {
    const text = await res.text();
    if (!res.ok) {
      let message = text.trim();
      try {
        const e = JSON.parse(text) as { error?: string; messages?: string[] };
        message = e.messages?.join('; ') || e.error || message;
      } catch {
        // keep the raw text
      }
      throw new Error(`Twenty ${method} ${path} returned ${res.status}: ${message.slice(0, 300)}`);
    }
    return (text ? JSON.parse(text) : undefined) as T;
  }

  private static collection(data: unknown, plural: string): TwentyRecord[] {
    if (Array.isArray(data)) return data as TwentyRecord[];
    const wrapped = (data as Record<string, unknown> | undefined)?.[plural];
    return Array.isArray(wrapped) ? (wrapped as TwentyRecord[]) : [];
  }

  async listAll(plural: string): Promise<TwentyRecord[]> {
    const out: TwentyRecord[] = [];
    let after = '';
    for (;;) {
      const q = new URLSearchParams({ limit: '60', depth: '0', ...(after ? { starting_after: after } : {}) });
      const env = await this.request<{ data: unknown; pageInfo?: { endCursor?: string; hasNextPage?: boolean } }>('GET', `/rest/${plural}?${q}`);
      out.push(...TwentyClient.collection(env.data, plural));
      if (!env.pageInfo?.hasNextPage || !env.pageInfo.endCursor) return out;
      after = env.pageInfo.endCursor;
    }
  }

  async create(plural: string, payload: TwentyRecord): Promise<string> {
    const env = await this.request<{ data: Record<string, TwentyRecord> }>('POST', `/rest/${plural}?depth=0`, payload);
    for (const record of Object.values(env.data ?? {})) if (recordId(record)) return recordId(record);
    throw new Error(`Twenty create ${plural} response has no record id`);
  }

  async update(plural: string, id: string, payload: TwentyRecord): Promise<void> {
    await this.request('PATCH', `/rest/${plural}/${encodeURIComponent(id)}?depth=0`, payload);
  }

  /**
   * Creates or updates many records in one call: a payload with `id` updates that record, one without
   * creates it. Returns the records Twenty stored (with their ids), in no guaranteed order.
   */
  async batchUpsert(plural: string, payloads: TwentyRecord[]): Promise<TwentyRecord[]> {
    if (!payloads.length) return [];
    const env = await this.request<{ data: Record<string, unknown> }>('POST', `/rest/batch/${plural}?upsert=true&depth=0`, payloads);
    const key = `create${plural.charAt(0).toUpperCase()}${plural.slice(1)}`;
    return TwentyClient.collection(env.data?.[key] ?? env.data, plural);
  }

  async delete(plural: string, id: string): Promise<void> {
    await this.request('DELETE', `/rest/${plural}/${encodeURIComponent(id)}`);
  }

  async metadataObjects(): Promise<MetadataObject[]> {
    const out: MetadataObject[] = [];
    let cursor = '';
    for (;;) {
      const q = new URLSearchParams({ limit: '60', ...(cursor ? { starting_after: cursor } : {}) });
      const env = await this.request<{ data: unknown; pageInfo?: { endCursor?: string; hasNextPage?: boolean } }>('GET', `/rest/metadata/objects?${q}`);
      out.push(...(TwentyClient.collection(env.data, 'objects') as unknown as MetadataObject[]));
      if (!env.pageInfo?.hasNextPage) return out;
      if (!env.pageInfo.endCursor || env.pageInfo.endCursor === cursor) throw new Error('Twenty metadata pagination returned an invalid cursor');
      cursor = env.pageInfo.endCursor;
    }
  }

  /** Checks the Seatiko Twenty app is installed: every object and field the sync writes exists with its type. */
  async checkSchema(): Promise<void> {
    const problems = schemaProblems(await this.metadataObjects());
    if (problems.length) {
      const list = problems.slice(0, 8).join(', ') + (problems.length > 8 ? ` and ${problems.length - 8} more` : '');
      throw new Error(`Twenty lacks the Seatiko app schema (${list}): run "yarn twenty app apply" in crm-app`);
    }
  }
}
