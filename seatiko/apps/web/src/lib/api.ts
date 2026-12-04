import { AUTH_CHANGE_EVENT, PROFILE_CHANGE_EVENT } from "@/lib/header-auth";
import { rememberFloorLayout } from "@/lib/floor-layout-cache";

// Empty string → same origin through nginx (:80) → /api/v1/...
const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "";

export const TOKEN_KEY = "fa_token";

export type LocaleCode = "ru" | "en" | "ro";
export type UserRole = "guest" | "restaurant" | "staff" | "admin";

export type ApplicationStatus =
  | "DRAFT"
  | "SUBMITTED"
  | "UNDER_REVIEW"
  | "APPROVED"
  | "REJECTED"
  | "PUBLISHED";

export type LocalizedString = { ru: string; en: string; ro: string };

/** One open day: HH:MM open/close (close ≤ open = after midnight; equal = round the clock). */
export type OpeningDayHours = { open: string; close: string };
/** A dated exception from the weekday hours (BACKEND_TASKS №32). */
export type HoursException = { date: string; closed: boolean; open?: string; close?: string; note?: string };
/** Structured weekly hours (Monday first, null = closed) plus dated exceptions. */
export type OpeningHoursSpec = { week: Array<OpeningDayHours | null>; exceptions: HoursException[] };

export type City = {
  id: string;
  slug: string;
  name: LocalizedString;
  available: boolean;
  country: string;
  center?: MapCoordinates;
  bounds?: MapBounds;
};

export type MapCoordinates = { lat: number; lng: number };
export type MapBounds = { south: number; west: number; north: number; east: number };
export type MapConfig = {
  cities: City[];
  country_bounds: MapBounds;
  google_maps_key: string;
  google_maps_id: string;
};

export type Venue = {
  id: string;
  city_id: string;
  name: LocalizedString;
  description: LocalizedString;
  cuisine: string[];
  rating: number;
  review_count?: number;
  price_level: number;
  address: LocalizedString;
  lat: number;
  lng: number;
  average_check: number;
  open_now: boolean;
  free_tables: number;
  image_url: string;
  photo_urls?: string[];
  website?: string;
  google_place_id?: string;
  reviews?: VenueReview[];
  alcohol_license_valid?: boolean;
  session_start_before_min?: number;
  release_before_min?: number;
  booking_interval_min?: number;
  visit_duration_min?: number;
  max_visit_duration_min?: number;
  hold_minutes?: number;
  max_late_arrival_min?: number;
  allow_preorder?: boolean;
  preorder_lead_min?: number;
  /** After this many no-shows in 180 days (BACKEND_TASKS №41); 1–20. */
  no_show_limit?: number;
  /** off | confirm | block — what happens at the no-show limit. */
  no_show_limit_action?: "off" | "confirm" | "block";
  /** MDL a guest pays online to hold a booking; 0 = none (BACKEND_TASKS №41). Needs online payments. */
  deposit_amount?: number;
  hours_text?: string;
  /** Online booking on (BACKEND_TASKS №60); until the API sends it, the page derives it from the tables. */
  bookable?: boolean;
  table_count?: number;
  booking_disabled_reason?: string;
  /** Venue contacts (BACKEND_TASKS №62); blocks that need them stay hidden until the API sends them. */
  phone?: string;
  event_phone?: string;
  event_telegram?: string;
  /** Structured hours when the venue has them (BACKEND_TASKS №32). */
  opening_hours?: OpeningHoursSpec | null;
};

export type VenueReview = {
  id?: string;
  venue_id?: string;
  author?: string;
  rating: number;
  text: string;
  lang?: string;
  relative_time?: string;
  /** ISO time the review was written (BACKEND_TASKS №61); shown in the guest's language. */
  published_at?: string;
  verified_visit?: boolean;
  source?: string;
  profile_url?: string;
};

export type VenuePlaces = {
  source: string;
  google_place_id?: string;
  rating: number;
  review_count: number;
  photo_urls: string[];
  reviews: VenueReview[];
  live_google: boolean;
};

export type MapPlace = {
  id: string;
  name: LocalizedString;
  lat: number;
  lng: number;
  address: LocalizedString;
  rating?: number;
  google_place_id?: string;
  in_database: boolean;
  bookable: boolean;
  venue_id?: string;
  free_tables?: number;
  open_now?: boolean | null;
  cuisine?: string[];
  price_level?: number;
  average_check?: number;
  website?: string;
  /** Partner venues: the owner's weekly hours line (canonical "Mon–Sun 10:00–23:00" form). */
  hours_text?: string;
  /** Open-data places (not partners yet): phone, OSM opening_hours, kind and datasets. */
  phone?: string;
  opening_hours?: string;
  category?: string;
  sources?: string[];
  /** Partner cover photo for the map popup and list (BACKEND_TASKS №70); until then the map joins `/venues` photos. */
  cover_url?: string;
  /** Amenity flags such as "terrace" for the map chips (BACKEND_TASKS №71); the chip is hidden while absent. */
  features?: string[];
};

export type MapPlacesResponse = {
  city_id: string;
  country: string;
  center: MapCoordinates;
  bounds: MapBounds;
  places: MapPlace[];
  source: {
    google_enabled: boolean;
    google_status: "ready" | "disabled" | "unavailable" | "not_requested";
    google_count: number;
    database_count: number;
    /** Places from OpenStreetMap / Overture (Nest API). */
    open_data_count?: number;
    open_data_updated_at?: string | null;
    attribution?: string;
  };
  /** Set when /discover filters are sent: places in the area, matches, and which filter to loosen at 0. */
  filters?: {
    total: number;
    matched: number;
    relax?: { filter: string; matched: number };
  };
};

export type TableStatus = "FREE" | "RESERVED" | "OCCUPIED" | "CLEANING";

export type Table = {
  id: string;
  venue_id: string;
  number: number;
  seats: number;
  status: TableStatus;
  occupied_since?: string | null;
  reserved_for?: string | null;
  reservation_id?: string | null;
  x: number;
  y: number;
  zone?: string;
  qr_token?: string;
  /** Turned 90° on the floor plan (BACKEND_TASKS №28). */
  rotation?: 0 | 90;
  /** OCCUPIED: when the guests should leave (BACKEND_TASKS №62); null when that cannot be told. */
  estimated_free_at?: string | null;
};

/** Bar, kitchen, entrance per zone and turned tables, as the server keeps them (parse with parseLayout). */
export type ApiFloorLayout = {
  v: 1;
  zones: Record<string, unknown>;
  rot?: Record<string, 90>;
};

/** A venue's tables with its floor layout (null = none saved yet). */
export type VenueFloor = { tables: Table[]; floor_layout: ApiFloorLayout | null };

function keepFloor(venueId: string, floor: Partial<VenueFloor>): VenueFloor {
  const tables = floor.tables ?? [];
  const out = { tables, floor_layout: floor.floor_layout ?? null };
  rememberFloorLayout([venueId, tables[0]?.venue_id], out.floor_layout);
  return out;
}

export type User = {
  id: string;
  /** "" for an account created with Telegram (or Apple without an email) until one is added. */
  email: string;
  /** false while the account has no email (Telegram, Apple without an email). */
  has_email?: boolean;
  phone?: string;
  first_name: string;
  last_name: string;
  display_name: string;
  locale: string;
  role?: UserRole | string;
  diet_preferences?: string[];
  favorite_venues?: string[];
  /** Profile photo (POST /me/avatar), absolute or `/media/...`; load it through `mediaUrl`. */
  avatar_url?: string;
  deleted_at?: string;
  /** Read-only: staff confirmed 18+ in person (APP_LOGIC §8.4). */
  adult_preorder_allowed?: boolean;
  adult_verification?: AdultVerification;
  /** false for an account created with Google until it sets a password. */
  has_password?: boolean;
  /** The address was confirmed (emailed link, Google or a password reset). Owners need it to submit a venue. */
  email_verified?: boolean;
  terms_accepted_at?: string;
  created_at: string;
  /** No-shows and late cancellations over 180 days (BACKEND_TASKS №41). */
  reliability?: { no_shows: number; late_cancellations: number; warning: boolean };
};

/**
 * Sign-in options of the server (GET /auth/providers). `demo_login`: the demo accounts exist
 * on this server (absent on an older API: keep showing them).
 */
export type AuthProviders = {
  google: { enabled: boolean; client_id: string };
  /** Sign in with Apple: client_id is the Services ID (APPLE_CLIENT_IDS on the server). */
  apple?: { enabled: boolean; client_id: string };
  /** Telegram Login Widget: the bot (TELEGRAM_BOT_TOKEN / TELEGRAM_BOT_USERNAME on the server). */
  telegram?: { enabled: boolean; bot_username: string; bot_id: string };
  demo_login?: boolean;
};
/** A Google account connected to the user (GET /me/identities). */
export type ConnectedIdentity = { provider: "google" | "apple" | "telegram"; email: string; created_at: string };

/** Who confirmed the guest is 18+, where and when (shown read-only in the account). */
export type AdultVerification = {
  verified_at: string;
  verified_by_staff_id: string;
  verified_by_staff_role: "waiter" | "manager" | "admin" | string;
  verified_by_staff_display_name: string;
  verified_at_venue_id: string;
  id_document_checked: boolean;
  id_document_type: "id_card" | "passport" | "other" | string;
  revoked_at?: string;
  revoked_by_staff_id?: string;
};

export type AuthResponse = { token: string; user: User };

export type VenueApplication = {
  id: string;
  owner_user_id: string;
  status: ApplicationStatus;
  name: LocalizedString;
  description: LocalizedString;
  address: LocalizedString;
  cuisine: string[];
  /** Venue format (RestaurantTypeId); "" or missing = not chosen yet. */
  venue_type?: string;
  phone: string;
  email: string;
  website?: string;
  city_id: string;
  lat: number;
  lng: number;
  price_level: number;
  average_check: number;
  photo_urls: string[];
  /** Chosen cover among photo_urls; empty/missing = first photo (BACKEND_TASKS №25). */
  cover_url?: string;
  hours_text: string;
  /** Structured hours when set; hours_text is derived from it (BACKEND_TASKS №32). */
  opening_hours?: OpeningHoursSpec | null;
  /** Banquet contacts shown on the guest event inquiry (BACKEND_TASKS №62). */
  event_phone?: string;
  event_telegram?: string;
  reject_reason?: string;
  venue_id?: string | null;
  booking_interval_min?: number;
  hold_minutes?: number;
  allow_preorder?: boolean;
  session_start_before_min?: number;
  release_before_min?: number;
  max_late_arrival_min?: number;
  visit_duration_min?: number;
  max_visit_duration_min?: number;
  created_at: string;
  updated_at: string;
  submitted_at?: string | null;
  /** The last moderation decision (approved or rejected). */
  reviewed_at?: string;
  published_at?: string;
};

export type ApplicationActivity = {
  id: string;
  application_id: string;
  actor_user_id: string;
  actor_role: string;
  action: string;
  /** null when nothing was listed (the API never sends an empty array). */
  changed_fields: string[] | null;
  note?: string;
  created_at: string;
};

/** One "was → became" of a venue journal entry; profile entries carry field names only (null values). */
export type VenueActivityChange = { field: string; before: unknown; after: unknown };

/** An entry of the venue journal (GET /restaurant/activity, BACKEND_TASKS №33). */
export type VenueActivity = {
  id: string;
  /** The published venue id, or the application id before publication. */
  venue_id: string;
  actor: { user_id: string; role: "owner" | "admin" | "staff" | "guest" | "system" | string; name: string };
  action: string;
  target_type: string;
  target_id?: string;
  target_label?: string;
  changes: VenueActivityChange[];
  note?: string;
  /** `profile`: the application journal (profile, photos, moderation, change requests). */
  source: "venue" | "profile";
  /** PROFILE_CHANGE_* entries since BACKEND_TASKS №34: the change request they belong to. */
  change_request_id?: string;
  created_at: string;
};

export type VenueActivityPage = { activity: VenueActivity[]; next_cursor?: string };

/** What a venue role may do (BACKEND_TASKS №20). */
export type VenuePermission = string;

/** A venue the signed-in user owns or works at (GET /me/venues, BACKEND_TASKS №36). */
export type MyVenue = {
  venue_id: string;
  application_id?: string;
  name: LocalizedString;
  published: boolean;
  role: "owner" | "staff";
  staff_role?: { key: string; name: string; color: string };
  permissions: VenuePermission[];
};

export type ApplicationUpdate = {
  name?: LocalizedString;
  description?: LocalizedString;
  address?: LocalizedString;
  cuisine?: string[];
  venue_type?: string;
  phone?: string;
  email?: string;
  website?: string;
  city_id?: string;
  lat?: number;
  lng?: number;
  price_level?: number;
  average_check?: number;
  hours_text?: string;
  /** Prefer this over hours_text so the API keeps day-off and after-midnight hours (№32). */
  opening_hours?: OpeningHoursSpec;
  event_phone?: string;
  event_telegram?: string;
  /** Change requests only (BACKEND_TASKS №49): photos from uploadChangePhoto, added on approval. */
  add_photos?: string[];
  /** Change requests only: published photos to take down on approval. */
  remove_photos?: string[];
};

export type Reservation = {
  id: string;
  user_id: string;
  venue_id: string;
  table_id: string;
  table_ids?: string[];
  table_numbers?: number[];
  guests: number;
  reserved_for: string;
  duration_min?: number;
  status: string;
  /** Why PENDING waits for the venue (BACKEND_TASKS №41). */
  pending_reason?: "large_party" | "frequent_no_shows" | string;
  notes?: string;
  source?: "WEB" | "ANDROID" | "IOS" | "PHONE" | "WALK_IN";
  arrival_confirmed_at?: string | null;
  expected_arrival?: string | null;
  created_at: string;
  /** Active preorder of this reservation, if any. */
  preorder?: Order;
  /** The guest's review of this visit, when one exists (BACKEND_TASKS №61). */
  review?: VenueReview;
  venue_name?: LocalizedString;
  table_number?: number;
  /** Staff list (BACKEND_TASKS №53): the guest's name; the phone only with venue.reservations. */
  guest_name?: string;
  guest_phone?: string;
  /** When the guest sat down (QR or seated by staff). */
  seated_at?: string | null;
};

export type EventInquiry = {
  id: string;
  user_id: string;
  venue_id: string;
  venue_name?: LocalizedString;
  event_type: "birthday" | "banquet" | "corporate" | "romantic" | "other" | string;
  guest_count: number;
  preferred_date: string;
  contact_method: "chat" | "call" | string;
  contact_phone: string;
  contact_name: string;
  notes?: string;
  status: string;
  admin_phone?: string;
  admin_telegram?: string;
  created_at: string;
  updated_at?: string;
};

export type RestaurantReservation = {
  id: string;
  venue_id: string;
  venue_name: LocalizedString;
  table_id: string;
  table_number: number;
  guest_name: string;
  guest_email: string;
  guests: number;
  reserved_for: string;
  status: string;
  arrival_confirmed_at?: string | null;
  created_at: string;
  /** Active preorder of this booking, if any. */
  preorder?: Order;
  /* One list for the cabinet (BACKEND_TASKS №29): what the venue-panel list used to add. */
  table_ids?: string[];
  table_numbers?: number[];
  /** The booking's length, or the venue's visit length. */
  duration_min?: number;
  source?: string;
  notes?: string;
  expected_arrival?: string | null;
  /** The guest sat down (QR or seated by staff), unlike arrival_confirmed_at ("I'm coming"). */
  seated_at?: string | null;
  updated_at?: string;
  /** The guest's phone (BACKEND_TASKS №23); absent for deleted accounts and 30 days after the visit. */
  guest_phone?: string;
  cancelled_by?: string;
  cancel_reason?: string;
  cancelled_late?: boolean;
  /** Why a PENDING booking waits: large_party | frequent_no_shows (BACKEND_TASKS №41). */
  pending_reason?: "large_party" | "frequent_no_shows" | string;
  guest_no_shows?: number;
  guest_late_cancellations?: number;
};

export type Session = {
  id: string;
  user_id: string;
  venue_id: string;
  table_id: string;
  reservation_id?: string | null;
  status: string;
  started_at: string;
  closed_at?: string | null;
};

export type MenuItem = {
  id: string;
  venue_id: string;
  category: LocalizedString;
  name: LocalizedString;
  description: LocalizedString;
  /** Full composition for the dish popup. */
  ingredients?: LocalizedString;
  /** Allergen codes: gluten, milk, eggs, fish, … — localised in the UI. */
  allergens?: string[];
  price: number;
  /** Portion in grams (food). */
  weight_g?: number;
  /** Portion in millilitres (drinks). */
  volume_ml?: number;
  /** Dish photo (absolute URL or path under the API). */
  image_url?: string;
  contains_alcohol: boolean;
  /** 18+ item: preorder needs `adult_preorder_allowed`; always true for alcohol. */
  requires_age_18?: boolean;
  /** `popular` | `vegetarian` | `spicy`. */
  tags?: string[];
  position?: number;
  stopped?: boolean;
  /** 1200×800 photo for the dish card when the photo was uploaded (`image_url` is then the 600×600 one). */
  image_wide_url?: string;
  /** Owner menu: languages with no own name / description yet. */
  missing_translations?: LocaleCode[];
  /** Owner menu, stopped dishes: when it comes back by itself (null = until resumed by hand). */
  stopped_until?: string | null;
  stopped_at?: string | null;
  stopped_by?: { id: string; name: string } | null;
  /** Owner menu: sent back with PATCH so a dish changed elsewhere is not overwritten (409). */
  version?: number;
};

export type OrderItem = {
  menu_item_id: string;
  name: LocalizedString;
  qty: number;
  /** Per unit, fixed when ordered. */
  price: number;
  requires_age_18?: boolean;
  contains_alcohol?: boolean;
  /** 18+ items of a preorder: staff check an ID in person before serving. */
  age_check?: "PENDING_AGE_CHECK" | "CONFIRMED";
  /** The dish was deleted or stopped after ordering. */
  unavailable?: boolean;
};

export type Order = {
  id: string;
  session_id: string;
  user_id: string;
  venue_id: string;
  items: OrderItem[];
  status: string;
  total: number;
  created_at: string;
  updated_at: string;
  check_number?: string;
  payment_method?: string;
  paid_at?: string | null;
  venue_name?: LocalizedString;
  /** Dishes ordered ahead for a reservation (`PUT /reservations/:id/preorder`). */
  preorder?: boolean;
  reservation_id?: string;
  /** Kitchen starts at this time; the guest can change or cancel until then. */
  kitchen_at?: string;
  kitchen_due?: boolean;
  adult_items_removed_at?: string;
  /** Stage times, each stamped once (BACKEND_TASKS №52). */
  preparing_at?: string | null;
  ready_at?: string | null;
  served_at?: string | null;
  cancelled_at?: string | null;
  cancel_reason?: string;
  /** Staff lists: the table of the QR session, else the booking's tables. */
  table_id?: string;
  table_number?: number;
  table_numbers?: number[];
};

export type HolidayCollection = {
  id: string;
  slug: string;
  title: LocalizedString;
  venue_ids: string[];
};

export type WaitlistStatus =
  | "WAITING"
  | "READY"
  | "SEATED"
  | "LEFT"
  | "EXPIRED";

export type WaitlistEntry = {
  id: string;
  venue_id: string;
  user_id?: string;
  guest_name: string;
  phone?: string;
  guests: number;
  zone?: string;
  note?: string;
  status: WaitlistStatus;
  source: string;
  table_id?: string;
  created_at: string;
  notified_at?: string | null;
  seated_at?: string | null;
  closed_at?: string | null;
  position?: number;
  quoted_wait_min?: number;
  table_number?: number;
  venue_name?: LocalizedString;
  /** How the guest was called (BACKEND_TASKS №56). */
  notified_via?: ("app" | "sms")[];
  /** READY: the held table is released after this. */
  call_expires_at?: string;
  closed_by?: "guest" | "staff" | "system";
  /** Closed by staff or by the call expiry: «Вернуть» works until then. */
  undo_until?: string;
};

export type WaitlistSummary = {
  venue_id: string;
  waiting: number;
  quoted_wait_min: number;
  free_tables: number;
};

export type DiscoverAiPrefs = {
  cuisine: string[];
  restaurant_type: string[];
  budget?: { min: number; max: number } | null;
  occasion: string[];
  practical: string[];
};

export type DiscoverResult = {
  /** Ranked venues (same order as `ranked`). */
  venues: Venue[];
  ranked?: { venue_id: string; score: number; reasons: string[] }[];
  prefs?: DiscoverAiPrefs;
  /** Ready for `/?${query_string}#map`. */
  query_string?: string;
  /** false when nothing passes the filters and the ranking is approximate. */
  exact?: boolean;
  source?: "groq" | "rules";
  explanation?: LocalizedString | string;
};

export type QrSessionResponse = {
  session: Session;
  venue?: Venue;
  table?: Table;
};

export class ApiError extends Error {
  status: number;
  code: string;
  /** Seconds to wait before trying again (429 too_many_attempts / rate_limited). */
  retryAfter?: number;

  constructor(status: number, code: string, retryAfter?: number) {
    super(code);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export function pickLocale(
  s: LocalizedString | string | undefined | null,
  locale: LocaleCode,
): string {
  if (!s) return "";
  if (typeof s === "string") return s;
  return s[locale] || s.en || s.ru || "";
}

/** Prefix relative upload URLs with API origin when needed. */
export function mediaUrl(url: string): string {
  if (!url) return "";
  if (/^(https?:\/\/|blob:|data:)/i.test(url)) return url;
  const base = API_URL.replace(/\/$/, "");
  return `${base}${url.startsWith("/") ? url : `/${url}`}`;
}

export function emptyLocalized(ru = ""): LocalizedString {
  return { ru, en: ru, ro: ru };
}

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null) {
  if (typeof window === "undefined") return;
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
  window.dispatchEvent(new Event(AUTH_CHANGE_EVENT));
}

type RequestOpts = {
  method?: string;
  body?: unknown;
  auth?: boolean;
  query?: Record<string, string | number | undefined | null>;
  signal?: AbortSignal;
};

async function apiFetch<T>(path: string, opts: RequestOpts = {}): Promise<T> {
  const url = new URL(`${API_URL}${path}`, typeof window !== "undefined" ? window.location.origin : "http://localhost");
  if (opts.query) {
    for (const [k, v] of Object.entries(opts.query)) {
      if (v !== undefined && v !== null && v !== "") {
        url.searchParams.set(k, String(v));
      }
    }
  }

  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.auth !== false) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(url.toString(), {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    cache: "no-store",
    signal: opts.signal,
  });

  if (!res.ok) {
    let code = `http_${res.status}`;
    let retryAfter = Number(res.headers.get("Retry-After")) || undefined;
    try {
      const err = (await res.json()) as { error?: string; retry_after?: number };
      if (err.error) code = err.error;
      if (typeof err.retry_after === "number") retryAfter = err.retry_after;
    } catch {
      /* ignore */
    }
    throw new ApiError(res.status, code, retryAfter);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export async function fetchCities(): Promise<City[]> {
  const data = await apiFetch<{ cities: City[] }>("/api/v1/cities", {
    auth: false,
  });
  return data.cities ?? [];
}

export async function fetchVenues(cityId = "city-balti"): Promise<Venue[]> {
  const data = await apiFetch<{ venues: Venue[] }>("/api/v1/venues", {
    auth: false,
    query: { city_id: cityId },
  });
  return data.venues ?? [];
}

/** Filters / sort / cursor pages for GET /venues (BACKEND_TASKS №73). Always send `limit` so the API pages. */
export type CatalogVenuesQuery = {
  cityId?: string;
  q?: string;
  free?: boolean;
  openNow?: boolean;
  minRating?: number;
  cuisine?: readonly string[];
  priceLevel?: number;
  sort?: "recommended" | "rating" | "free_tables" | "check_asc" | "check_desc";
  limit?: number;
  cursor?: string;
  bounds?: MapBounds;
  signal?: AbortSignal;
};

export type CatalogVenuesPage = {
  venues: Venue[];
  total: number;
  next_cursor?: string;
};

export async function fetchCatalogVenues(query: CatalogVenuesQuery = {}): Promise<CatalogVenuesPage> {
  const data = await apiFetch<{ venues: Venue[]; total?: number; next_cursor?: string | null }>(
    "/api/v1/venues",
    {
      auth: false,
      signal: query.signal,
      query: {
        city_id: query.cityId ?? "all",
        q: query.q?.trim() || undefined,
        free: query.free ? "true" : undefined,
        open_now: query.openNow ? "true" : undefined,
        min_rating: query.minRating,
        cuisine: query.cuisine?.length ? query.cuisine.join(",") : undefined,
        price_level: query.priceLevel || undefined,
        sort: query.sort && query.sort !== "recommended" ? query.sort : undefined,
        // Always set limit so the server returns total + next_cursor (legacy callers omit it).
        limit: query.limit ?? 8,
        cursor: query.cursor,
        bounds: query.bounds
          ? [query.bounds.south, query.bounds.west, query.bounds.north, query.bounds.east].join(",")
          : undefined,
      },
    },
  );
  const venues = data.venues ?? [];
  return {
    venues,
    total: typeof data.total === "number" ? data.total : venues.length,
    ...(data.next_cursor ? { next_cursor: data.next_cursor } : {}),
  };
}

export async function fetchMapPlaces(
  cityId: string,
  options: {
    includeGoogle: boolean;
    locale: LocaleCode;
    bounds?: MapBounds;
    query?: string;
    bookableOnly?: boolean;
    /** Server-side quick chips (BACKEND_TASKS №71). */
    openNow?: boolean;
    features?: string[];
    /** Encoded /discover preferences (encodePreferences) for server-side match counts. */
    filters?: string;
    /** Guest position for the "nearby" filter. */
    near?: { lat: number; lng: number } | null;
    signal?: AbortSignal;
  },
): Promise<MapPlacesResponse> {
  const { bounds, includeGoogle, locale, query, bookableOnly, openNow, features, filters, near, signal } = options;
  return apiFetch<MapPlacesResponse>("/api/v1/map/places", {
    auth: false,
    signal,
    query: {
      city_id: cityId,
      lang: locale,
      include_google: String(includeGoogle),
      bounds: bounds && [bounds.south, bounds.west, bounds.north, bounds.east].join(","),
      q: query?.trim(),
      bookable_only: bookableOnly ? "true" : undefined,
      open_now: openNow ? "true" : undefined,
      features: features?.length ? features.join(",") : undefined,
      ...(filters ? Object.fromEntries(new URLSearchParams(filters)) : {}),
      lat: near ? near.lat : undefined,
      lng: near ? near.lng : undefined,
    },
  });
}

export function fetchMapConfig(): Promise<MapConfig> {
  return apiFetch<MapConfig>("/api/v1/map/config", { auth: false });
}

export async function fetchVenue(id: string): Promise<Venue> {
  const data = await apiFetch<{ venue: Venue }>(`/api/v1/venues/${id}`, {
    auth: false,
  });
  return data.venue;
}

export async function fetchVenuePlaces(id: string): Promise<VenuePlaces> {
  return apiFetch<VenuePlaces>(`/api/v1/venues/${id}/places`, { auth: false });
}

export async function fetchTables(venueId: string): Promise<Table[]> {
  return (await fetchVenueFloor(venueId)).tables;
}

/** Public tables with the floor layout; the layout is remembered for the floor plan. */
export async function fetchVenueFloor(venueId: string): Promise<VenueFloor> {
  const data = await apiFetch<Partial<VenueFloor>>(`/api/v1/venues/${venueId}/tables`, { auth: false });
  return keepFloor(venueId, data);
}

export type VenueScheduleSlot = {
  id: string;
  table_id: string;
  table_number: number;
  starts_at: string;
  /** null: guests are seated and when they leave cannot be told (BACKEND_TASKS №62). */
  ends_at: string | null;
  kind: "RESERVATION" | "OCCUPIED" | string;
  estimated_free_at?: string | null;
};

export async function fetchVenueSchedule(
  venueId: string,
): Promise<VenueScheduleSlot[]> {
  const data = await apiFetch<{ slots: VenueScheduleSlot[] }>(
    `/api/v1/venues/${venueId}/schedule`,
    { auth: false },
  );
  return data.slots ?? [];
}

export type ApiAvailabilitySlot = { starts_at: string; table_id: string; table_number: number };

/** One venue's answer from GET /availability (server-side free table search). */
export type ApiVenueAvailability = {
  venue_id: string;
  duration_min: number;
  fits: boolean;
  exact: boolean;
  slots: ApiAvailabilitySlot[];
  later_today?: ApiAvailabilitySlot[];
  unavailable_reason?: "closed" | "fully_booked" | "party_too_small" | "too_many_guests" | "no_tables" | "outside_horizon";
  day_hours?: { open_min: number; close_min: number } | null;
  /** Card fields embedded so /book can skip a separate GET /venues. */
  name?: LocalizedString;
  address?: LocalizedString;
  cuisine?: string[];
  rating?: number;
  image_url?: string;
  photo_urls?: string[];
  price_level?: number;
  average_check?: number;
  free_tables?: number;
  open_now?: boolean;
  hours_text?: string;
  bookable?: boolean;
};

export type AvailabilityResponse = {
  venues: ApiVenueAvailability[];
  /** City-wide opening window for the queried day (minutes from midnight). */
  day_window?: { open_min: number; close_min: number };
  timezone?: string;
};

/** Venues with a free table for `guests` around `at` (or the earliest that `date`), best match first. */
export async function fetchAvailability(
  params: {
    cityId?: string;
    /** Wanted start; omit for "as soon as possible". */
    at?: Date | null;
    /** Local day YYYY-MM-DD, used when `at` is omitted. */
    date?: string;
    guests: number;
    durationMin: number;
    limit?: number;
  },
  signal?: AbortSignal,
): Promise<AvailabilityResponse> {
  return apiFetch<AvailabilityResponse>("/api/v1/availability", {
    auth: false,
    signal,
    query: {
      city_id: params.cityId ?? "city-balti",
      at: params.at ? params.at.toISOString() : undefined,
      date: params.at ? undefined : params.date,
      guests: params.guests,
      duration_min: params.durationMin,
      limit: params.limit,
    },
  });
}

export type PublicStats = {
  average_rating?: number;
  published_venues?: number;
  published_venues_by_city?: Record<string, number>;
  bookable_venues?: number;
};

export async function fetchPublicStats(signal?: AbortSignal): Promise<PublicStats> {
  return apiFetch<PublicStats>("/api/v1/public/stats", { auth: false, signal });
}

export type PublicStatus = {
  status: "ok" | "degraded" | "down";
  services: Record<string, "ok" | "degraded" | "down">;
};

export async function fetchPublicStatus(signal?: AbortSignal): Promise<PublicStatus> {
  return apiFetch<PublicStatus>("/api/v1/public/status", { auth: false, signal });
}

export async function subscribeCityLaunch(
  cityId: string,
  body: { email?: string; user?: boolean },
): Promise<{ subscription: { id: string; city_id: string; email: string; status: string } }> {
  return apiFetch(`/api/v1/cities/${cityId}/launch-subscriptions`, {
    method: "POST",
    // Public route; still send the token when the guest is signed in so the API can take their e-mail.
    auth: body.user === true || Boolean(getToken()),
    body,
  });
}

export async function fetchMenu(venueId: string): Promise<MenuItem[]> {
  const data = await apiFetch<{ items?: MenuItem[]; menu?: MenuItem[] }>(
    `/api/v1/venues/${venueId}/menu`,
    { auth: false },
  );
  return data.items ?? data.menu ?? [];
}

export async function fetchCollections(): Promise<HolidayCollection[]> {
  const data = await apiFetch<{ collections: HolidayCollection[] }>(
    "/api/v1/collections",
    { auth: false },
  );
  return data.collections ?? [];
}

export async function discoverAi(input: {
  query: string;
  city_id?: string;
  locale?: string;
  prefs?: DiscoverAiPrefs;
  filters?: string[];
}): Promise<DiscoverResult> {
  return apiFetch<DiscoverResult>("/api/v1/discover/ai", {
    method: "POST",
    body: input,
    auth: false,
  });
}

export async function register(input: {
  email: string;
  password: string;
  first_name?: string;
  last_name?: string;
  locale?: string;
  role?: UserRole;
  /** The form showed the terms and privacy policy: the server records the acceptance. */
  terms_accepted?: boolean;
  terms_version?: string;
}): Promise<AuthResponse> {
  const data = await apiFetch<AuthResponse>("/api/v1/auth/register", {
    method: "POST",
    body: input,
    auth: false,
  });
  setToken(data.token);
  return data;
}

export async function login(input: {
  email: string;
  password: string;
}): Promise<AuthResponse> {
  const data = await apiFetch<AuthResponse>("/api/v1/auth/login", {
    method: "POST",
    body: input,
    auth: false,
  });
  setToken(data.token);
  return data;
}

export async function fetchAuthProviders(): Promise<AuthProviders> {
  return apiFetch<AuthProviders>("/api/v1/auth/providers", { auth: false });
}

/** Emails a reset link when the address has an account; the answer is the same either way. */
export async function forgotPassword(email: string): Promise<void> {
  await apiFetch<{ status: string }>("/api/v1/auth/forgot-password", { method: "POST", body: { email }, auth: false });
}

/** New password from the emailed link; signs in (older sessions end). */
export async function resetPassword(token: string, newPassword: string): Promise<AuthResponse> {
  const data = await apiFetch<AuthResponse>("/api/v1/auth/reset-password", {
    method: "POST",
    body: { token, new_password: newPassword },
    auth: false,
  });
  setToken(data.token);
  return data;
}

/** Emails the signed-in user a link that confirms their address. */
export async function sendEmailVerification(): Promise<{ status: "sent" | "already_verified"; email: string }> {
  return apiFetch("/api/v1/auth/send-verification", { method: "POST", body: {} });
}

/** Confirms the address with the token from the emailed link (no sign-in needed). */
export async function verifyEmail(token: string): Promise<{ status: "verified"; email: string }> {
  return apiFetch("/api/v1/auth/verify-email", { method: "POST", body: { token }, auth: false });
}

/**
 * Sign in or sign up with the ID token from the Google button. 409 link_required: an
 * account with this email exists — sign in with its password, then connect Google.
 */
/** Sign in with Apple: identity token (+ the name Apple gives only on the first sign-in). */
export async function appleSignIn(input: {
  credential: string;
  nonce?: string;
  first_name?: string;
  last_name?: string;
  role?: UserRole;
  locale?: string;
  terms_accepted?: boolean;
  terms_version?: string;
}): Promise<AuthResponse & { created: boolean }> {
  const data = await apiFetch<AuthResponse & { created: boolean }>("/api/v1/auth/apple", { method: "POST", body: input, auth: false });
  setToken(data.token);
  return data;
}

/** Telegram Login Widget: the signed fields exactly as Telegram returned them. */
export async function telegramSignIn(input: {
  auth_data: Record<string, string | number>;
  role?: UserRole;
  locale?: string;
  terms_accepted?: boolean;
  terms_version?: string;
}): Promise<AuthResponse & { created: boolean }> {
  const data = await apiFetch<AuthResponse & { created: boolean }>("/api/v1/auth/telegram", { method: "POST", body: input, auth: false });
  setToken(data.token);
  return data;
}

export async function googleSignIn(input: {
  credential: string;
  /** The nonce of this sign-in's request to Google; the token must carry it. */
  nonce?: string;
  role?: UserRole;
  locale?: string;
}): Promise<AuthResponse & { created: boolean }> {
  const data = await apiFetch<AuthResponse & { created: boolean }>("/api/v1/auth/google", {
    method: "POST",
    body: input,
    auth: false,
  });
  setToken(data.token);
  return data;
}

export async function listIdentities(): Promise<ConnectedIdentity[]> {
  const data = await apiFetch<{ identities: ConnectedIdentity[] }>("/api/v1/me/identities");
  return data.identities ?? [];
}

export async function connectGoogle(input: { credential: string; nonce?: string; password?: string }): Promise<ConnectedIdentity[]> {
  const data = await apiFetch<{ identities: ConnectedIdentity[] }>("/api/v1/me/identities/google", {
    method: "POST",
    body: input,
  });
  return data.identities ?? [];
}

export async function disconnectGoogle(): Promise<ConnectedIdentity[]> {
  const data = await apiFetch<{ identities: ConnectedIdentity[] }>("/api/v1/me/identities/google", {
    method: "DELETE",
  });
  return data.identities ?? [];
}

export function logout() {
  setToken(null);
}

export async function fetchMe(): Promise<User> {
  const data = await apiFetch<{ user: User }>("/api/v1/me");
  return data.user;
}

export async function updateMe(input: {
  first_name?: string;
  last_name?: string;
  display_name?: string;
  phone?: string;
  locale?: string;
  diet_preferences?: string[];
  favorite_venues?: string[];
}): Promise<User> {
  const data = await apiFetch<{ user: User }>("/api/v1/me", {
    method: "PATCH",
    body: input,
  });
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PROFILE_CHANGE_EVENT));
  return data.user;
}

export async function updateEmail(email: string): Promise<User> {
  const data = await apiFetch<{ user: User }>("/api/v1/me/email", {
    method: "PATCH",
    body: { email },
  });
  return data.user;
}

export async function updatePassword(input: {
  /** Not needed when an account created with Google sets its first password. */
  old_password?: string;
  new_password: string;
}): Promise<void> {
  await apiFetch<{ status: string }>("/api/v1/me/password", {
    method: "PATCH",
    body: input,
  });
}

export function redirectPathForRole(role?: string | null): string {
  if (role === "admin") return "/admin";
  if (role === "restaurant") return "/cabinet";
  if (role === "staff") return "/staff";
  if (role === "guest") return "/account";
  return "/";
}

/* —— Restaurant applications —— */

export async function listMyApplications(): Promise<VenueApplication[]> {
  const data = await apiFetch<{ applications: VenueApplication[] }>(
    "/api/v1/restaurant/applications",
  );
  return data.applications ?? [];
}

export async function getApplication(id: string): Promise<VenueApplication> {
  const data = await apiFetch<{ application: VenueApplication }>(
    `/api/v1/restaurant/applications/${id}`,
  );
  return data.application;
}

export async function listApplicationActivity(
  id: string,
): Promise<ApplicationActivity[]> {
  const data = await apiFetch<{ activity: ApplicationActivity[] }>(
    `/api/v1/restaurant/applications/${id}/activity`,
  );
  return data.activity ?? [];
}

/**
 * The venue journal, newest first: bookings, floor, menu, team, rules and the application journal in one
 * feed. `venue_id` takes a venue or its application id; `cursor` is next_cursor of the previous page.
 */
export async function listVenueActivity(
  params: {
    venue_id?: string;
    cursor?: string;
    limit?: number;
    q?: string;
    actions?: string[];
    from?: string;
    to?: string;
    actor?: string;
    type?: string;
  } = {},
): Promise<VenueActivityPage> {
  const query = new URLSearchParams();
  if (params.venue_id) query.set("venue_id", params.venue_id);
  if (params.cursor) query.set("cursor", params.cursor);
  if (params.limit) query.set("limit", String(params.limit));
  if (params.q?.trim()) query.set("q", params.q.trim());
  if (params.actions?.length) query.set("actions", params.actions.join(","));
  if (params.from) query.set("from", params.from);
  if (params.to) query.set("to", params.to);
  if (params.actor) query.set("actor", params.actor);
  if (params.type) query.set("type", params.type);
  const qs = query.toString();
  const data = await apiFetch<VenueActivityPage>(`/api/v1/restaurant/activity${qs ? `?${qs}` : ""}`);
  return { activity: data.activity ?? [], ...(data.next_cursor ? { next_cursor: data.next_cursor } : {}) };
}

/** Venues the user owns or works at, with their permissions there. */
export async function fetchMyVenues(): Promise<{ admin: boolean; venues: MyVenue[] }> {
  const data = await apiFetch<{ admin: boolean; venues: MyVenue[] }>("/api/v1/me/venues");
  return { admin: Boolean(data.admin), venues: data.venues ?? [] };
}

export async function listRestaurantReservations(): Promise<
  RestaurantReservation[]
> {
  const data = await apiFetch<{ reservations: RestaurantReservation[] }>(
    "/api/v1/restaurant/reservations",
  );
  return data.reservations ?? [];
}

export async function createApplication(): Promise<VenueApplication> {
  const data = await apiFetch<{ application: VenueApplication }>(
    "/api/v1/restaurant/applications",
    { method: "POST", body: {} },
  );
  return data.application;
}

export async function deleteApplication(id: string): Promise<void> {
  await apiFetch<{ ok: boolean }>(`/api/v1/restaurant/applications/${id}`, {
    method: "DELETE",
  });
}

export async function updateApplication(
  id: string,
  input: ApplicationUpdate,
): Promise<VenueApplication> {
  const data = await apiFetch<{ application: VenueApplication }>(
    `/api/v1/restaurant/applications/${id}`,
    { method: "PATCH", body: input },
  );
  return data.application;
}

export async function submitApplication(id: string): Promise<VenueApplication> {
  const data = await apiFetch<{ application: VenueApplication }>(
    `/api/v1/restaurant/applications/${id}/submit`,
    { method: "POST", body: {} },
  );
  return data.application;
}

export async function uploadApplicationPhoto(
  id: string,
  file: File,
): Promise<VenueApplication> {
  const url = new URL(
    `${API_URL}/api/v1/restaurant/applications/${id}/photos`,
    typeof window !== "undefined" ? window.location.origin : "http://localhost",
  );
  const form = new FormData();
  form.append("photo", file);

  const headers: Record<string, string> = { Accept: "application/json" };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(url.toString(), {
    method: "POST",
    headers,
    body: form,
    cache: "no-store",
  });

  if (!res.ok) {
    let code = `http_${res.status}`;
    try {
      const err = (await res.json()) as { error?: string };
      if (err.error) code = err.error;
    } catch {
      /* ignore */
    }
    throw new ApiError(res.status, code);
  }

  const data = (await res.json()) as {
    application?: VenueApplication;
    photo_url?: string;
  };
  if (data.application) return data.application;
  return getApplication(id);
}

/* —— Ownership (BACKEND_TASKS №21) —— */

export type TransferPerson = { id: string; name: string; email: string };

/** An offer to hand a venue over to another account. */
export type OwnershipTransfer = {
  id: string;
  application_id: string;
  application_name: LocalizedString;
  venue_id?: string;
  /** The owner at the time of the offer. */
  from: TransferPerson;
  to: TransferPerson;
  /** The role the previous owner keeps in the team (co_owner…); "" — they leave. */
  keep_role: string;
  status: "PENDING" | "ACCEPTED" | "DECLINED" | "CANCELLED" | string;
  created_at: string;
  decided_at?: string;
};

export async function offerOwnershipTransfer(applicationId: string, email: string, keepRole: string): Promise<OwnershipTransfer> {
  const data = await apiFetch<{ transfer: OwnershipTransfer }>(`/api/v1/restaurant/applications/${applicationId}/ownership-transfers`, {
    method: "POST",
    body: { email, ...(keepRole ? { keep_role: keepRole } : {}) },
  });
  return data.transfer;
}

export async function listOwnershipTransfers(applicationId: string): Promise<OwnershipTransfer[]> {
  const data = await apiFetch<{ transfers: OwnershipTransfer[] }>(`/api/v1/restaurant/applications/${applicationId}/ownership-transfers`);
  return data.transfers ?? [];
}

export async function cancelOwnershipTransfer(applicationId: string, transferId: string): Promise<OwnershipTransfer> {
  const data = await apiFetch<{ transfer: OwnershipTransfer }>(`/api/v1/restaurant/applications/${applicationId}/ownership-transfers/${transferId}`, { method: "DELETE" });
  return data.transfer;
}

/** Offers of venues waiting for the signed-in account. */
export async function listMyOwnershipTransfers(): Promise<OwnershipTransfer[]> {
  const data = await apiFetch<{ transfers: OwnershipTransfer[] }>("/api/v1/me/ownership-transfers");
  return data.transfers ?? [];
}

export async function answerOwnershipTransfer(transferId: string, answer: "accept" | "decline"): Promise<OwnershipTransfer> {
  const data = await apiFetch<{ transfer: OwnershipTransfer }>(`/api/v1/me/ownership-transfers/${transferId}/${answer}`, { method: "POST" });
  return data.transfer;
}

/** Takes a submitted application back to draft while no moderator has started (BACKEND_TASKS №50). */
export async function withdrawApplication(id: string): Promise<VenueApplication> {
  const data = await apiFetch<{ application: VenueApplication }>(`/api/v1/restaurant/applications/${id}/withdraw`, { method: "POST" });
  return data.application;
}

/** A photo for a change request of an approved or published venue; returns its URL for `add_photos` (№49). */
export async function uploadChangePhoto(id: string, file: File): Promise<string> {
  const url = new URL(
    `${API_URL}/api/v1/restaurant/applications/${id}/change-photos`,
    typeof window !== "undefined" ? window.location.origin : "http://localhost",
  );
  const form = new FormData();
  form.append("photo", file);
  const headers: Record<string, string> = { Accept: "application/json" };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url.toString(), { method: "POST", headers, body: form, cache: "no-store" });
  if (!res.ok) {
    let code = `http_${res.status}`;
    try {
      const err = (await res.json()) as { error?: string };
      if (err.error) code = err.error;
    } catch {
      /* ignore */
    }
    throw new ApiError(res.status, code);
  }
  return ((await res.json()) as { url: string }).url;
}

/** The owner withdraws a pending change request (BACKEND_TASKS №19). */
export async function withdrawProfileChangeRequest(applicationId: string, requestId: string): Promise<ProfileChangeRequest> {
  const data = await apiFetch<{ change_request: ProfileChangeRequest }>(
    `/api/v1/restaurant/applications/${applicationId}/change-requests/${requestId}`,
    { method: "DELETE" },
  );
  return data.change_request;
}

export async function removeApplicationPhoto(
  id: string,
  photoUrl: string,
): Promise<VenueApplication> {
  const data = await apiFetch<{ application: VenueApplication }>(
    `/api/v1/restaurant/applications/${id}/photos`,
    { method: "DELETE", body: { url: photoUrl } },
  );
  return data.application;
}

/** New order of every current photo (BACKEND_TASKS №25); applies at once, including published venues. */
export async function reorderApplicationPhotos(id: string, photos: string[]): Promise<VenueApplication> {
  const data = await apiFetch<{ application: VenueApplication }>(
    `/api/v1/restaurant/applications/${id}/photos/order`,
    { method: "PATCH", body: { photos } },
  );
  return data.application;
}

/** Cover photo among the venue's photos (BACKEND_TASKS №25); applies at once. */
export async function setApplicationCover(id: string, url: string): Promise<VenueApplication> {
  const data = await apiFetch<{ application: VenueApplication }>(
    `/api/v1/restaurant/applications/${id}/cover`,
    { method: "PATCH", body: { url } },
  );
  return data.application;
}

/* —— Admin —— */

export async function adminListApplications(
  status?: ApplicationStatus | "",
): Promise<VenueApplication[]> {
  const data = await apiFetch<{ applications: VenueApplication[] }>(
    "/api/v1/admin/applications",
    { query: status ? { status } : undefined },
  );
  return data.applications ?? [];
}

export async function adminReviewApplication(
  id: string,
  input: {
    status: "UNDER_REVIEW" | "APPROVED" | "REJECTED";
    reject_reason?: string;
  },
): Promise<VenueApplication> {
  const data = await apiFetch<{ application: VenueApplication }>(
    `/api/v1/admin/applications/${id}/review`,
    { method: "POST", body: input },
  );
  return data.application;
}

export async function adminPublishApplication(
  id: string,
): Promise<VenueApplication> {
  const data = await apiFetch<{ application: VenueApplication }>(
    `/api/v1/admin/applications/${id}/publish`,
    { method: "POST", body: {} },
  );
  return data.application;
}

/** How long the booking form waits for the API before telling the guest it failed. */
export const BOOKING_TIMEOUT_MS = 30_000;

export async function createReservation(input: {
  venue_id: string;
  table_id: string;
  table_ids?: string[];
  guests: number;
  reserved_for: string;
  /** Guest-chosen booking length; omitted = venue default. */
  duration_min?: number;
  notes?: string;
}): Promise<Reservation> {
  const data = await apiFetch<{ reservation: Reservation }>(
    "/api/v1/reservations",
    {
      method: "POST",
      body: { ...input, source: "WEB" },
      // A request that never answers must not leave the form stuck on "Booking…".
      signal: AbortSignal.timeout(BOOKING_TIMEOUT_MS),
    },
  );
  return data.reservation;
}

export async function updateReservation(
  reservationId: string,
  input: {
    table_id?: string;
    table_ids?: string[];
    guests?: number;
    reserved_for?: string;
    notes?: string;
  },
): Promise<Reservation> {
  const data = await apiFetch<{ reservation: Reservation }>(
    `/api/v1/reservations/${reservationId}`,
    { method: "PATCH", body: input },
  );
  return data.reservation;
}

export async function createEventInquiry(input: {
  venue_id: string;
  event_type: string;
  guest_count: number;
  preferred_date: string;
  contact_method: string;
  contact_phone: string;
  contact_name: string;
  notes?: string;
}): Promise<EventInquiry> {
  const data = await apiFetch<{ inquiry: EventInquiry }>(
    "/api/v1/event-inquiries",
    { method: "POST", body: input },
  );
  return data.inquiry;
}

export async function listEventInquiries(): Promise<EventInquiry[]> {
  const data = await apiFetch<{ inquiries: EventInquiry[] }>(
    "/api/v1/event-inquiries",
  );
  return data.inquiries ?? [];
}

export async function fetchReservations(): Promise<Reservation[]> {
  const data = await apiFetch<{ reservations: Reservation[] }>(
    "/api/v1/reservations",
  );
  return data.reservations ?? [];
}

/** Published Seatiko reviews of a venue (BACKEND_TASKS №61). */
export async function fetchVenueReviews(
  venueId: string,
  query: { lang?: string; limit?: number; cursor?: string } = {},
): Promise<{ reviews: VenueReview[]; next_cursor?: string }> {
  return apiFetch(`/api/v1/venues/${venueId}/reviews`, {
    auth: false,
    query: { lang: query.lang, limit: query.limit, cursor: query.cursor },
  });
}

/** One review per visited booking (CHECKED_IN / COMPLETED). */
export async function createVenueReview(
  venueId: string,
  input: { reservation_id: string; rating: number; text?: string; lang: string },
): Promise<VenueReview> {
  const data = await apiFetch<{ review: VenueReview }>(`/api/v1/venues/${venueId}/reviews`, {
    method: "POST",
    body: input,
  });
  return data.review;
}

export async function openSessionFromQr(token: string): Promise<QrSessionResponse> {
  const normalized = token.trim();
  const separator = normalized.includes(":") ? ":" : normalized.includes("/") ? "/" : null;
  const parts = separator ? normalized.split(separator) : [];
  const venueId = parts[0] || "venue-1";
  const tableId = parts[1] || "t1";
  const qrToken = parts.slice(2).join(separator ?? ":") || "demo";
  return apiFetch<QrSessionResponse>("/api/v1/sessions/qr", {
    method: "POST",
    body: { venue_id: venueId, table_id: tableId, token: qrToken },
  });
}

export async function fetchOrders(): Promise<Order[]> {
  const data = await apiFetch<{ orders: Order[] }>("/api/v1/orders");
  return data.orders ?? [];
}

export async function createOrder(input: {
  session_id: string;
  venue_id: string;
  items: { menu_item_id: string; qty: number }[];
}): Promise<Order> {
  const data = await apiFetch<{ order: Order }>(`/api/v1/sessions/${input.session_id}/orders`, {
    method: "POST",
    body: { items: input.items },
  });
  return data.order;
}

export async function callWaiter(input: {
  session_id: string;
  reason: string;
}): Promise<{ id: string; status: string }> {
  const data = await apiFetch<{ waiter_call: { id: string; status: string } }>(`/api/v1/sessions/${input.session_id}/waiter-calls`, {
    method: "POST",
    body: { reason: input.reason },
  });
  return data.waiter_call;
}

export async function closeSession(sessionId: string): Promise<Session> {
  const data = await apiFetch<{ session: Session }>(
    `/api/v1/sessions/${sessionId}/close`,
    { method: "POST", body: {} },
  );
  return data.session;
}

export async function payOrder(input: {
  order_id: string;
  method: "app" | "venue";
}): Promise<{ status: string; order?: Order }> {
  return apiFetch("/api/v1/payments", {
    method: "POST",
    body: input,
  });
}

export async function watchTable(input: {
  venue_id: string;
  table_id: string;
}): Promise<{ id: string }> {
  const data = await apiFetch<{ watch: { id: string } }>(`/api/v1/tables/${input.table_id}/watch`, {
    method: "POST",
    body: { venue_id: input.venue_id },
  });
  return data.watch;
}

export async function confirmArrival(
  reservationId: string,
  input?: { expected_arrival?: string },
): Promise<Reservation> {
  const data = await apiFetch<{ reservation: Reservation }>(
    `/api/v1/reservations/${reservationId}/confirm-arrival`,
    { method: "POST", body: input ?? {} },
  );
  return data.reservation;
}

export async function cancelReservation(
  reservationId: string,
): Promise<Reservation> {
  const data = await apiFetch<{ reservation: Reservation }>(
    `/api/v1/reservations/${reservationId}/cancel`,
    { method: "POST" },
  );
  return data.reservation;
}

export async function deleteReservation(
  reservationId: string,
): Promise<void> {
  await apiFetch(`/api/v1/reservations/${reservationId}`, {
    method: "DELETE",
  });
}

export async function clearHistoryReservations(): Promise<{ cleared: number }> {
  return await apiFetch<{ cleared: number }>(`/api/v1/reservations/history`, {
    method: "DELETE",
  });
}

export async function fetchWaitlistSummary(
  venueId: string,
): Promise<WaitlistSummary> {
  const data = await apiFetch<{ summary: WaitlistSummary }>(
    `/api/v1/venues/${venueId}/waitlist/summary`,
    { auth: false },
  );
  return data.summary;
}

export async function joinWaitlist(input: {
  venue_id: string;
  guests: number;
  phone?: string;
  zone?: string;
  note?: string;
  guest_name?: string;
}): Promise<WaitlistEntry> {
  const data = await apiFetch<{ entry: WaitlistEntry }>("/api/v1/waitlist", {
    method: "POST",
    body: { ...input, source: "WEB" },
  });
  return data.entry;
}

export async function fetchMyWaitlist(): Promise<WaitlistEntry[]> {
  const data = await apiFetch<{ waitlist: WaitlistEntry[] }>("/api/v1/waitlist");
  return data.waitlist ?? [];
}

export async function leaveWaitlist(id: string): Promise<WaitlistEntry> {
  const data = await apiFetch<{ entry: WaitlistEntry }>(`/api/v1/waitlist/${id}`, {
    method: "DELETE",
  });
  return data.entry;
}

export async function staffListWaitlist(
  venueId: string,
): Promise<WaitlistEntry[]> {
  const data = await apiFetch<{ waitlist: WaitlistEntry[] }>(
    "/api/v1/staff/waitlist",
    { query: { venue_id: venueId } },
  );
  return data.waitlist ?? [];
}

export async function staffAddWaitlist(input: {
  venue_id: string;
  guest_name: string;
  guests: number;
  phone?: string;
  note?: string;
}): Promise<WaitlistEntry> {
  const data = await apiFetch<{ entry: WaitlistEntry }>("/api/v1/staff/waitlist", {
    method: "POST",
    body: input,
  });
  return data.entry;
}

export async function staffNotifyWaitlist(
  id: string,
  tableId?: string,
): Promise<WaitlistEntry> {
  const data = await apiFetch<{ entry: WaitlistEntry }>(
    `/api/v1/staff/waitlist/${id}/notify`,
    { method: "POST", body: { table_id: tableId ?? "" } },
  );
  return data.entry;
}

export async function staffSeatWaitlist(
  id: string,
  tableId?: string,
): Promise<WaitlistEntry> {
  const data = await apiFetch<{ entry: WaitlistEntry }>(
    `/api/v1/staff/waitlist/${id}/seat`,
    { method: "POST", body: { table_id: tableId ?? "" } },
  );
  return data.entry;
}

/** Free a table or send it to cleaning (BACKEND_TASKS №54); freeing closes the guest's session. */
export async function staffSetTableStatus(id: string, status: "FREE" | "CLEANING"): Promise<void> {
  await apiFetch(`/api/v1/staff/tables/${id}/status`, { method: "POST", body: { status } });
}

/** Undo «Ушёл» / «Не пришёл» (409 undo_expired after 30 minutes). */
export async function staffReopenWaitlist(id: string): Promise<WaitlistEntry> {
  const data = await apiFetch<{ entry: WaitlistEntry }>(`/api/v1/staff/waitlist/${id}/reopen`, { method: "POST", body: {} });
  return data.entry;
}

export async function staffCloseWaitlist(
  id: string,
  status: "LEFT" | "EXPIRED" = "LEFT",
): Promise<WaitlistEntry> {
  const data = await apiFetch<{ entry: WaitlistEntry }>(
    `/api/v1/staff/waitlist/${id}/close`,
    { method: "POST", body: { status } },
  );
  return data.entry;
}

export function priceLevelLabel(level: number): string {
  return "€".repeat(Math.max(1, Math.min(3, level || 1)));
}

export function formatTime(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export type VenueAnalytics = {
  venue_id: string;
  reservations_by_status: Record<string, number>;
  free_tables: number;
  waiter_calls_pending: number;
  orders_by_status: Record<string, number>;
  total_tables: number;
};

export type StaffMember = {
  id: string;
  venue_id: string;
  user_id?: string;
  name?: string;
  email: string;
  /** Venue role key (see VenueRole.key). */
  role: string;
  /** INVITED | DECLINED | PENDING_APPROVAL (asked by the shift QR) | ACTIVE | REVOKED */
  status: string;
  /** From an open clock session (BACKEND_TASKS №44); owners no longer toggle this. */
  on_shift?: boolean;
  on_shift_since?: string;
  phone?: string;
  created_at: string;
  /** Invitation by email (BACKEND_TASKS №15): when it was (last) sent and until when its link works. */
  invited_at?: string;
  invite_expires_at?: string;
  accepted_at?: string;
};

/** An invitation as the /staff/join page shows it (BACKEND_TASKS №15). */
export type StaffInvite = {
  id: string;
  venue_id: string;
  venue_name: LocalizedString;
  role: string;
  /** The owner's name of the role; "" = the preset name of `role`. */
  role_name: string;
  role_color?: string;
  name?: string;
  email: string;
  invited_by_name: string;
  invited_at?: string;
  expires_at?: string;
  /** An account with this address exists: sign in to accept (else sign up from the link). */
  account_exists: boolean;
};

export type WorkShift = {
  id: string;
  venue_id: string;
  staff_id: string;
  staff_name: string;
  /** Venue role key (see VenueRole.key). */
  role: string;
  /** Owner's role name; "" = translated preset name of `role`. */
  role_name?: string;
  role_color?: string;
  date: string; // YYYY-MM-DD
  start_time: string; // HH:MM
  end_time: string; // HH:MM
  status: "PENDING" | "CONFIRMED" | "DECLINED" | "SWAP_REQUESTED";
  note?: string;
  reason?: string;
  /** Series that created this shift (BACKEND_TASKS №32); omitted for one-off shifts. */
  pattern_id?: string;
  created_at: string;
  updated_at: string;
};

/** A shift series (BACKEND_TASKS №32): cycle 2/2, 5/2, … or chosen weekdays. */
export type ShiftPattern = {
  id: string;
  venue_id: string;
  kind: "cycle" | "weekdays";
  on_days?: number;
  off_days?: number;
  weekdays?: number[];
  start_date: string;
  end_date: string;
  start_time: string;
  end_time: string;
  staff: { staff_id: string; phase?: number }[];
  note?: string;
  created_at: string;
  updated_at: string;
};

export type ShiftPatternSkipped = { staff_id: string; date: string; reason: string };

export type CreateShiftPatternInput = {
  kind: "cycle" | "weekdays";
  on_days?: number;
  off_days?: number;
  weekdays?: number[];
  start_date: string;
  end_date: string;
  start_time: string;
  end_time: string;
  staff: { staff_id: string; phase?: number }[];
  note?: string;
  allow_short_rest?: boolean;
};

export type UpdateShiftPatternInput = {
  from_date?: string;
  end_date?: string;
  start_time?: string;
  end_time?: string;
  staff?: { staff_id: string; phase?: number }[];
  note?: string;
  allow_short_rest?: boolean;
};

export type ShiftPatternWriteResult = {
  pattern: ShiftPattern;
  shifts: WorkShift[];
  created_count: number;
  skipped: ShiftPatternSkipped[];
  kept_count?: number;
  deleted_count?: number;
};

/** Saves the plan; `layout` (bar, kitchen, entrance, rotation) is saved with it, omitted = kept. */
export async function replaceVenueTables(
  venueId: string,
  tables: { number: number; seats: number; x: number; y: number; zone?: string }[],
  layout?: ApiFloorLayout,
): Promise<VenueFloor> {
  const data = await apiFetch<Partial<VenueFloor>>(
    `/api/v1/restaurant/venues/${venueId}/tables`,
    { method: "PUT", body: layout ? { tables, layout } : { tables } },
  );
  return keepFloor(venueId, data);
}

export async function listOwnerMenu(venueId: string): Promise<MenuItem[]> {
  const data = await apiFetch<{ items?: MenuItem[]; menu?: MenuItem[] }>(
    `/api/v1/restaurant/venues/${venueId}/menu`,
  );
  return data.menu ?? data.items ?? [];
}

export async function upsertOwnerMenuItem(
  venueId: string,
  item: Partial<MenuItem> & { name: LocalizedString; price: number },
): Promise<MenuItem> {
  const data = await apiFetch<{ item: MenuItem }>(
    `/api/v1/restaurant/venues/${venueId}/menu`,
    { method: "POST", body: item },
  );
  return data.item;
}

export async function updateOwnerMenuItem(
  venueId: string,
  itemId: string,
  item: Partial<MenuItem> & { name: LocalizedString; price: number },
): Promise<MenuItem> {
  const data = await apiFetch<{ item: MenuItem }>(
    `/api/v1/restaurant/venues/${venueId}/menu/${itemId}`,
    { method: "PATCH", body: item },
  );
  return data.item;
}

export async function deleteOwnerMenuItem(
  venueId: string,
  itemId: string,
): Promise<void> {
  await apiFetch(`/api/v1/restaurant/venues/${venueId}/menu/${itemId}`, {
    method: "DELETE",
  });
}

export async function stopOwnerMenuItem(
  venueId: string,
  itemId: string,
  stopped = true,
  until?: "end_of_day" | string | null,
): Promise<MenuItem> {
  const data = await apiFetch<{ item: MenuItem }>(
    `/api/v1/restaurant/venues/${venueId}/menu/${itemId}/stop`,
    { method: "POST", body: until === undefined ? { stopped } : { stopped, until } },
  );
  return data.item;
}

export type MenuBulkResult = { id: string; ok: boolean; changed?: boolean; error?: string };

/** One action for many dishes in one transaction; returns the result per dish and the whole menu. */
export async function bulkOwnerMenu(
  venueId: string,
  body: {
    action: "stop" | "resume" | "move" | "delete";
    item_ids: string[];
    /** move: an existing category key, or names. */
    category?: string | Partial<LocalizedString>;
    until?: "end_of_day" | string | null;
  },
): Promise<{ results: MenuBulkResult[]; menu: MenuItem[] }> {
  const data = await apiFetch<{ results?: MenuBulkResult[]; menu?: MenuItem[] }>(
    `/api/v1/restaurant/venues/${venueId}/menu/bulk`,
    { method: "POST", body },
  );
  return { results: data.results ?? [], menu: data.menu ?? [] };
}

/** Renames a category (by its key) in the languages given, on every dish of it. */
export async function renameOwnerMenuCategory(
  venueId: string,
  key: string,
  name: Partial<LocalizedString>,
): Promise<MenuItem[]> {
  const data = await apiFetch<{ menu?: MenuItem[] }>(
    `/api/v1/restaurant/venues/${venueId}/menu/categories`,
    { method: "PATCH", body: { key, name } },
  );
  return data.menu ?? [];
}

/** Deletes a category with its dishes, or moves them to `moveTo` (another category key) first. */
export async function deleteOwnerMenuCategory(venueId: string, key: string, moveTo?: string): Promise<MenuItem[]> {
  const query = new URLSearchParams({ key });
  if (moveTo) query.set("move_to", moveTo);
  const data = await apiFetch<{ menu?: MenuItem[] }>(
    `/api/v1/restaurant/venues/${venueId}/menu/categories?${query.toString()}`,
    { method: "DELETE" },
  );
  return data.menu ?? [];
}

/** Order of categories and dishes: `[{ key, item_ids }]`. */
export async function reorderOwnerMenu(
  venueId: string,
  categories: { key: string; item_ids: string[] }[],
): Promise<MenuItem[]> {
  const data = await apiFetch<{ menu?: MenuItem[] }>(
    `/api/v1/restaurant/venues/${venueId}/menu/order`,
    { method: "PUT", body: { categories } },
  );
  return data.menu ?? [];
}

/** Uploads a dish photo (JPEG/PNG/WebP ≤ 5 MB); the server keeps a square and a wide JPEG. */
export async function uploadOwnerMenuPhoto(venueId: string, itemId: string, file: File): Promise<MenuItem> {
  const token = getToken();
  const form = new FormData();
  form.append("photo", file);
  const url = new URL(`${API_URL}/api/v1/restaurant/venues/${venueId}/menu/${itemId}/photo`, window.location.origin);
  const res = await fetch(url.toString(), {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
  });
  if (!res.ok) {
    let code = `http_${res.status}`;
    try {
      const err = (await res.json()) as { error?: string };
      if (err.error) code = err.error;
    } catch {
      /* ignore */
    }
    throw new ApiError(res.status, code);
  }
  return ((await res.json()) as { item: MenuItem }).item;
}

/** The owner's tables with QR tokens and the floor layout (an unpublished application's draft plan too). */
export async function listVenueQR(venueId: string): Promise<VenueFloor> {
  const data = await apiFetch<Partial<VenueFloor>>(`/api/v1/restaurant/venues/${venueId}/qr`);
  return keepFloor(venueId, data);
}

export async function regenerateVenueQR(venueId: string): Promise<VenueFloor> {
  const data = await apiFetch<Partial<VenueFloor>>(`/api/v1/restaurant/venues/${venueId}/qr/regenerate`, {
    method: "POST",
    body: {},
  });
  return keepFloor(venueId, data);
}

/** The QR codes to print as an A4 PDF, with the floor plan first (BACKEND_TASKS №27). */
export async function downloadVenueQrSheet(venueId: string, lang: string): Promise<Blob> {
  const url = new URL(`${API_URL}/api/v1/restaurant/venues/${venueId}/qr/print`, window.location.origin);
  url.searchParams.set("format", "pdf");
  url.searchParams.set("plan", "1");
  url.searchParams.set("lang", ["ru", "en", "ro"].includes(lang) ? lang : "ru");
  const token = getToken();
  const res = await fetch(url.toString(), { headers: token ? { Authorization: `Bearer ${token}` } : {}, cache: "no-store" });
  if (!res.ok) throw new ApiError(res.status, `http_${res.status}`);
  return res.blob();
}

export type BookingRulesPatch = Partial<{
  booking_interval_min: number;
  visit_duration_min: number;
  max_visit_duration_min: number;
  hold_minutes: number;
  max_late_arrival_min: number;
  session_start_before_min: number;
  release_before_min: number;
  preorder_lead_min: number;
  allow_preorder: boolean;
  /** null resets to the Seatiko default (3). */
  no_show_limit: number | null;
  /** null resets to confirm. */
  no_show_limit_action: "off" | "confirm" | "block" | null;
  /** MDL booking deposit; 409 provider_unavailable until online payments are connected. */
  deposit_amount: number;
}>;

export async function updateBookingRules(venueId: string, rules: BookingRulesPatch): Promise<Venue> {
  const data = await apiFetch<{ venue: Venue }>(
    `/api/v1/restaurant/venues/${venueId}/booking-rules`,
    { method: "PATCH", body: rules },
  );
  return data.venue;
}

export async function fetchVenueAnalytics(
  venueId: string,
): Promise<VenueAnalytics> {
  const data = await apiFetch<{ analytics: VenueAnalytics }>(
    `/api/v1/restaurant/venues/${venueId}/analytics`,
  );
  return data.analytics;
}

/**
 * Invites by email: the person gets a link and joins only after accepting it (an existing account
 * is also told in the app). `locale` is the email's language for an address without an account.
 */
export async function inviteVenueStaff(
  venueId: string,
  email: string,
  name?: string,
  role?: string,
  locale?: string,
): Promise<StaffMember> {
  const data = await apiFetch<{ staff: StaffMember }>(
    `/api/v1/restaurant/venues/${venueId}/staff/invite`,
    { method: "POST", body: { email, name, role, locale } },
  );
  return data.staff;
}

/** «Отправить ещё раз»: a new link (the old one stops working); also invites again after a decline. 409 too_soon. */
export async function resendVenueStaffInvite(venueId: string, staffId: string, locale?: string): Promise<StaffMember> {
  const data = await apiFetch<{ staff: StaffMember }>(`/api/v1/restaurant/venues/${venueId}/staff/${staffId}/resend-invite`, {
    method: "POST",
    body: { locale },
  });
  return data.staff;
}

/** Accepts someone who asked to join by the shift QR, in their current role. */
export async function approveVenueStaffJoin(venueId: string, staffId: string, role?: string): Promise<StaffMember> {
  const data = await apiFetch<{ staff: StaffMember }>(`/api/v1/restaurant/venues/${venueId}/staff/${staffId}/approve`, {
    method: "POST",
    body: role ? { role } : {},
  });
  return data.staff;
}

/** Drops a request to join; the person may scan the QR again. */
export async function declineVenueStaffJoin(venueId: string, staffId: string): Promise<void> {
  await apiFetch<{ ok: boolean }>(`/api/v1/restaurant/venues/${venueId}/staff/${staffId}/decline`, { method: "POST" });
}

/** Rotating shift QR for the cabinet screen (BACKEND_TASKS №15): refresh before `refresh_at`. */
export type StaffQrInvite = {
  venue_id: string;
  token: string;
  url: string;
  refresh_at: string;
  expires_at: string;
};

export async function fetchVenueStaffQrInvite(venueId: string): Promise<StaffQrInvite> {
  return apiFetch<StaffQrInvite>(`/api/v1/restaurant/venues/${venueId}/staff/qr-invite`);
}

// —— The invited person's side (/staff/join, BACKEND_TASKS №15) ——

/** What an invitation link is for; 404 invite_not_found, 409 invite_used / invite_declined / invite_expired. */
export async function previewStaffInvite(token: string): Promise<StaffInvite> {
  const data = await apiFetch<{ invite: StaffInvite }>("/api/v1/staff/invites/preview", { method: "POST", body: { token }, auth: false });
  return data.invite;
}

/** «Принять» by the link, signed in with the invited address (403 email_mismatch). */
export async function acceptStaffInvite(token: string): Promise<StaffMember> {
  const data = await apiFetch<{ staff: StaffMember }>("/api/v1/staff/invites/accept", { method: "POST", body: { token } });
  return data.staff;
}

/** «Отклонить» by the link; no sign-in needed. */
export async function declineStaffInvite(token: string): Promise<StaffMember> {
  const data = await apiFetch<{ staff: StaffMember }>("/api/v1/staff/invites/decline", { method: "POST", body: { token }, auth: false });
  return data.staff;
}

/** Signs up from the link with the invited address and joins the team (409 account_exists: sign in instead). */
export async function registerByStaffInvite(input: {
  token: string;
  first_name: string;
  last_name?: string;
  password: string;
  locale?: string;
}): Promise<AuthResponse & { staff: StaffMember }> {
  const data = await apiFetch<AuthResponse & { staff: StaffMember }>("/api/v1/staff/accept-invite", { method: "POST", body: input, auth: false });
  setToken(data.token);
  return data;
}

/** Open invitations to the signed-in person's address. */
export async function fetchMyStaffInvites(): Promise<StaffInvite[]> {
  const data = await apiFetch<{ invites: StaffInvite[] }>("/api/v1/staff/invites");
  return data.invites ?? [];
}

export async function acceptStaffInviteById(id: string): Promise<StaffMember> {
  const data = await apiFetch<{ staff: StaffMember }>(`/api/v1/staff/invites/${encodeURIComponent(id)}/accept`, { method: "POST" });
  return data.staff;
}

export async function declineStaffInviteById(id: string): Promise<StaffMember> {
  const data = await apiFetch<{ staff: StaffMember }>(`/api/v1/staff/invites/${encodeURIComponent(id)}/decline`, { method: "POST" });
  return data.staff;
}

/** Asks to join the venue of a scanned shift QR (the owner approves); 400 invalid_qr, 409 qr_expired / already_member. */
export async function requestStaffJoin(qr: string, name?: string): Promise<StaffMember> {
  const data = await apiFetch<{ staff: StaffMember }>("/api/v1/staff/request-join", { method: "POST", body: { qr, name } });
  return data.staff;
}

export async function listVenueWorkShifts(
  venueId: string,
  role?: string,
): Promise<WorkShift[]> {
  const data = await apiFetch<{ shifts: WorkShift[] }>(
    `/api/v1/restaurant/venues/${venueId}/shifts`,
    { query: role ? { role } : undefined },
  );
  return data.shifts ?? [];
}

export async function createVenueWorkShift(
  venueId: string,
  input: {
    staff_id: string;
    date: string;
    start_time: string;
    end_time: string;
    note?: string;
  },
): Promise<WorkShift> {
  const data = await apiFetch<{ shift: WorkShift }>(
    `/api/v1/restaurant/venues/${venueId}/shifts`,
    { method: "POST", body: input },
  );
  return data.shift;
}

export async function deleteVenueWorkShift(
  venueId: string,
  shiftId: string,
): Promise<void> {
  await apiFetch<{ ok: boolean }>(
    `/api/v1/restaurant/venues/${venueId}/shifts/${shiftId}`,
    { method: "DELETE" },
  );
}

export async function batchCreateVenueWorkShifts(
  venueId: string,
  input: {
    staff_ids: string[];
    dates: string[];
    start_time: string;
    end_time: string;
    note?: string;
  },
): Promise<WorkShift[]> {
  const data = await apiFetch<{ shifts: WorkShift[] }>(
    `/api/v1/restaurant/venues/${venueId}/shifts/batch`,
    { method: "POST", body: input },
  );
  return data.shifts ?? [];
}

export async function copyVenueWorkShiftsWeek(
  venueId: string,
  input: {
    source_start_date: string;
    target_start_date: string;
  },
): Promise<{ shifts: WorkShift[]; created_count: number; skipped_count: number }> {
  return apiFetch<{ shifts: WorkShift[]; created_count: number; skipped_count: number }>(
    `/api/v1/restaurant/venues/${venueId}/shifts/copy-week`,
    { method: "POST", body: input },
  );
}

export async function swapVenueWorkShiftStaff(
  venueId: string,
  shiftId: string,
  newStaffId: string,
): Promise<WorkShift> {
  const data = await apiFetch<{ shift: WorkShift }>(
    `/api/v1/restaurant/venues/${venueId}/shifts/${shiftId}/swap`,
    { method: "POST", body: { new_staff_id: newStaffId } },
  );
  return data.shift;
}

/** Shift series for the venue planner (BACKEND_TASKS №32). */
export async function listVenueShiftPatterns(venueId: string): Promise<ShiftPattern[]> {
  const data = await apiFetch<{ patterns: ShiftPattern[] }>(
    `/api/v1/restaurant/venues/${venueId}/shift-patterns`,
  );
  return data.patterns ?? [];
}

export async function createVenueShiftPattern(
  venueId: string,
  input: CreateShiftPatternInput,
): Promise<ShiftPatternWriteResult> {
  return apiFetch<ShiftPatternWriteResult>(`/api/v1/restaurant/venues/${venueId}/shift-patterns`, {
    method: "POST",
    body: input,
  });
}

export async function updateVenueShiftPattern(
  venueId: string,
  patternId: string,
  input: UpdateShiftPatternInput,
): Promise<ShiftPatternWriteResult> {
  return apiFetch<ShiftPatternWriteResult>(
    `/api/v1/restaurant/venues/${venueId}/shift-patterns/${patternId}`,
    { method: "PATCH", body: input },
  );
}

/** Deletes the series' shifts from `from` (default today); from its first day the series goes too. */
export async function deleteVenueShiftPattern(
  venueId: string,
  patternId: string,
  from?: string,
): Promise<{ ok: boolean; deleted_count: number; pattern_deleted: boolean }> {
  return apiFetch<{ ok: boolean; deleted_count: number; pattern_deleted: boolean }>(
    `/api/v1/restaurant/venues/${venueId}/shift-patterns/${patternId}`,
    { method: "DELETE", query: from ? { from } : undefined },
  );
}

export async function listMyStaffShifts(): Promise<WorkShift[]> {
  const data = await apiFetch<{ shifts: WorkShift[] }>(
    `/api/v1/staff/shifts`,
  );
  return data.shifts ?? [];
}

export async function respondStaffShift(
  shiftId: string,
  status: "CONFIRMED" | "DECLINED" | "SWAP_REQUESTED",
  reason?: string,
): Promise<WorkShift> {
  const data = await apiFetch<{ shift: WorkShift }>(
    `/api/v1/staff/shifts/${shiftId}/respond`,
    { method: "POST", body: { status, reason } },
  );
  return data.shift;
}

/** Takes back one's own decline or swap request: the shift returns to its earlier status. */
export async function withdrawStaffShift(shiftId: string): Promise<WorkShift> {
  const data = await apiFetch<{ shift: WorkShift }>(`/api/v1/staff/shifts/${shiftId}/withdraw`, { method: "POST", body: {} });
  return data.shift;
}

/** A team role of a venue: preset (waiter, barista…) or the owner's own. */
export type VenueRole = {
  id: string;
  venue_id: string;
  key: string;
  /** Owner's name; "" = translated preset name of `key`. */
  name: string;
  color: string;
  in_schedule: boolean;
  position: number;
  is_system: boolean;
  /** Stored for phase 2 (venue-scoped access); not shown or enforced yet. */
  permissions: string[];
  /** Fewest people of this role on shift, by weekday and hours (BACKEND_TASKS №31). */
  min_staffing?: StaffingRule[];
  created_at: string;
};

/** days: 1 = Monday … 7 = Sunday; from / to "HH:MM" both or neither (all day). */
export type StaffingRule = { id?: string; days: number[]; from?: string; to?: string; min: number };

export type VenueRolesResponse = {
  venue_type: string;
  roles: VenueRole[];
  /** Preset role keys of the venue type the venue does not have yet. */
  suggested: string[];
};

export type VenueRoleInput = {
  name?: string;
  color?: string;
  in_schedule?: boolean;
  position?: number;
  min_staffing?: StaffingRule[];
};

export async function listVenueRoles(venueId: string): Promise<VenueRolesResponse> {
  const data = await apiFetch<VenueRolesResponse>(`/api/v1/restaurant/venues/${venueId}/roles`);
  return { venue_type: data.venue_type ?? "", roles: data.roles ?? [], suggested: data.suggested ?? [] };
}

export async function createVenueRole(venueId: string, input: VenueRoleInput): Promise<VenueRole> {
  const data = await apiFetch<{ role: VenueRole }>(`/api/v1/restaurant/venues/${venueId}/roles`, {
    method: "POST",
    body: input,
  });
  return data.role;
}

export async function updateVenueRole(venueId: string, roleId: string, input: VenueRoleInput): Promise<VenueRole> {
  const data = await apiFetch<{ role: VenueRole }>(`/api/v1/restaurant/venues/${venueId}/roles/${roleId}`, {
    method: "PATCH",
    body: input,
  });
  return data.role;
}

/** Custom roles only; members move to `reassignTo` first (409 role_in_use without it). */
export async function deleteVenueRole(
  venueId: string,
  roleId: string,
  reassignTo?: string,
): Promise<{ ok: boolean; reassigned: number }> {
  return apiFetch<{ ok: boolean; reassigned: number }>(`/api/v1/restaurant/venues/${venueId}/roles/${roleId}`, {
    method: "DELETE",
    query: reassignTo ? { reassign_to: reassignTo } : undefined,
  });
}

/** Adds the venue type's preset roles it is missing (all or `keys`). */
export async function addVenuePresetRoles(venueId: string, keys?: string[]): Promise<VenueRole[]> {
  const data = await apiFetch<{ roles: VenueRole[] }>(`/api/v1/restaurant/venues/${venueId}/roles/preset`, {
    method: "POST",
    body: keys?.length ? { keys } : {},
  });
  return data.roles ?? [];
}

export async function assignVenueStaffRole(venueId: string, staffId: string, role: string): Promise<StaffMember> {
  const data = await apiFetch<{ staff: StaffMember }>(`/api/v1/restaurant/venues/${venueId}/staff/${staffId}`, {
    method: "PATCH",
    body: { role },
  });
  return data.staff;
}

export async function listVenueStaff(venueId: string): Promise<StaffMember[]> {
  const data = await apiFetch<{ staff: StaffMember[] }>(
    `/api/v1/restaurant/venues/${venueId}/staff`,
  );
  return data.staff ?? [];
}

export async function removeVenueStaff(
  venueId: string,
  staffId: string,
): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(
    `/api/v1/restaurant/venues/${venueId}/staff/${staffId}`,
    { method: "DELETE" },
  );
}

/** One clock session (BACKEND_TASKS №44): planned vs actual minutes are exposed; payroll math is unchanged. */
export type StaffClockEvent = {
  id: string;
  venue_id: string;
  staff_id: string;
  shift_id: string;
  clocked_in_at: string;
  clocked_out_at?: string;
  late: boolean;
  early_leave: boolean;
  auto_closed: boolean;
  planned?: { date: string; start_time: string; end_time: string; minutes?: number };
  actual_minutes?: number;
  created_at: string;
};

export type StaffClockStatus = {
  on_shift: boolean;
  on_shift_since?: string;
  can_clock_in?: boolean;
  reason?: string;
  clock?: StaffClockEvent;
  next_shift?: { id: string; date: string; start_time: string; end_time: string; late: boolean };
};

export async function fetchStaffClock(venueId: string): Promise<StaffClockStatus> {
  return apiFetch<StaffClockStatus>(`/api/v1/staff/clock`, { query: { venue_id: venueId } });
}

export async function staffClockIn(venueId: string): Promise<{ clock: StaffClockEvent; staff: StaffMember }> {
  return apiFetch(`/api/v1/staff/clock-in`, { method: "POST", body: { venue_id: venueId } });
}

export async function staffClockOut(venueId: string): Promise<{ clock: StaffClockEvent; staff: StaffMember }> {
  return apiFetch(`/api/v1/staff/clock-out`, { method: "POST", body: { venue_id: venueId } });
}

export async function fetchVenueOnShift(venueId: string): Promise<StaffMember[]> {
  const data = await apiFetch<{ staff: StaffMember[] }>(`/api/v1/restaurant/venues/${venueId}/staff/on-shift`);
  return data.staff;
}

export async function fetchStaffClockHistory(
  venueId: string,
  staffId: string,
  range?: { from?: string; to?: string },
): Promise<StaffClockEvent[]> {
  const data = await apiFetch<{ events: StaffClockEvent[] }>(
    `/api/v1/restaurant/venues/${venueId}/staff/${staffId}/clock`,
    { query: range },
  );
  return data.events;
}

/** A guest's call from the table (QR session): `reason` is order, bill, question, other or initial. */
export type WaiterCall = {
  id: string;
  session_id?: string;
  venue_id?: string;
  table_id: string;
  reason: string;
  status: "PENDING" | "ACCEPTED" | "DONE" | string;
  created_at?: string;
  /** BACKEND_TASKS №52: the table's number and who took the call when. */
  table_number?: number;
  accepted_at?: string;
  accepted_by?: string;
  accepted_by_name?: string;
  done_at?: string;
  updated_at?: string;
};

/** Every call of the venue, newest first (open and finished). */
export async function staffListWaiterCalls(venueId: string): Promise<WaiterCall[]> {
  const data = await apiFetch<{ waiter_calls: WaiterCall[] }>(
    `/api/v1/staff/waiter-calls?venue_id=${encodeURIComponent(venueId)}`,
  );
  return data.waiter_calls ?? [];
}

/** "I'm on it": PENDING → ACCEPTED (409 already_accepted when someone was faster). */
export async function staffAcceptWaiterCall(id: string): Promise<WaiterCall> {
  const data = await apiFetch<{ waiter_call: WaiterCall }>(`/api/v1/staff/waiter-calls/${id}/accept`, {
    method: "POST",
    body: {},
  });
  return data.waiter_call;
}

export async function staffCompleteWaiterCall(id: string): Promise<WaiterCall> {
  const data = await apiFetch<{ waiter_call: WaiterCall }>(`/api/v1/staff/waiter-calls/${id}/complete`, {
    method: "POST",
    body: {},
  });
  return data.waiter_call;
}

/**
 * In-person ID check of the 18+ lines of a preorder: approved keeps them (the document was
 * checked), refused removes them and tells the guest; an order left empty is cancelled.
 */
export async function staffAgeCheckOrder(orderId: string, approved: boolean): Promise<Order> {
  const data = await apiFetch<{ order: Order }>(`/api/v1/staff/orders/${orderId}/age-check`, {
    method: "POST",
    body: { id_document_checked: approved, approved },
  });
  return data.order;
}

/**
 * Bookings of one venue as the venue panel sees them (owner, admin or staff):
 * adds duration, guest notes, source, all held tables and the announced arrival time,
 * but no guest identity — the cabinet merges it with `listRestaurantReservations`.
 */
export async function staffListReservations(venueId: string): Promise<Reservation[]> {
  const data = await apiFetch<{ reservations: Reservation[] }>(
    `/api/v1/staff/reservations?venue_id=${encodeURIComponent(venueId)}`,
  );
  return data.reservations ?? [];
}

export async function staffListOrders(venueId: string): Promise<Order[]> {
  const data = await apiFetch<{ orders: Order[] }>(
    `/api/v1/staff/orders?venue_id=${encodeURIComponent(venueId)}`,
  );
  return data.orders ?? [];
}

export async function staffUpdateOrder(
  orderId: string,
  venueId: string,
  status: string,
): Promise<Order> {
  const data = await apiFetch<{ order: Order }>(
    `/api/v1/staff/orders/${orderId}`,
    { method: "PATCH", body: { status, venue_id: venueId } },
  );
  return data.order;
}

/** The owner's own profile change requests, newest first (all venues). */
export async function listMyChangeRequests(): Promise<ProfileChangeRequest[]> {
  const data = await apiFetch<{ change_requests: ProfileChangeRequest[] }>(
    "/api/v1/restaurant/change-requests",
  );
  return data.change_requests ?? [];
}

export async function submitProfileChangeRequest(
  applicationId: string,
  patch: ApplicationUpdate,
): Promise<ProfileChangeRequest> {
  // Only the changed fields: the moderator approves exactly this patch.
  const data = await apiFetch<{ change_request: ProfileChangeRequest }>(
    `/api/v1/restaurant/applications/${applicationId}/change-requests`,
    { method: "POST", body: patch },
  );
  return data.change_request;
}

/** Period figures + trends from GET /admin/overview?period= (BACKEND_TASKS №85). */
export type AdminOverviewTrend = {
  value: number;
  previous: number;
  delta: number;
  delta_pct: number | null;
};

export type AdminOverviewFigures = {
  revenue_paid_mdl: number;
  orders_paid: number;
  reservations: number;
  reservations_cancelled: number;
  orders: number;
  applications_submitted: number;
  venues_published: number;
  new_users: number;
};

export type AdminOverviewPeriod = {
  preset: "7d" | "30d" | "90d" | "custom";
  from: string;
  to: string;
  days: number;
};

export type AdminOverview = {
  users_total: number;
  guests_total: number;
  owners_total: number;
  staff_total: number;
  venues_published: number;
  applications_pending: number;
  reservations_active: number;
  reservations_total: number;
  orders_total: number;
  orders_paid: number;
  revenue_paid_mdl: number;
  waiter_calls_pending: number;
  change_requests_open: number;
  reservations_by_status: Record<string, number>;
  orders_by_status: Record<string, number>;
  /** Present when the request asked for a period. */
  period?: AdminOverviewPeriod;
  previous_period?: { from: string; to: string };
  figures?: AdminOverviewFigures;
  previous_figures?: AdminOverviewFigures;
  trends?: Partial<Record<keyof AdminOverviewFigures, AdminOverviewTrend>>;
};

/** One row of the platform journal (GET /admin/audit, BACKEND_TASKS №79). */
export type PlatformAuditEntry = {
  id: string;
  actor_user_id: string | null;
  actor_role: string;
  actor_name: string;
  actor_email?: string;
  action: string;
  target_type: string;
  target_id?: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  note?: string;
  created_at: string;
};

export type PlatformAuditPage = { audit: PlatformAuditEntry[]; next_cursor?: string | null };

export type AdminPerson = {
  id: string;
  email: string;
  phone?: string;
  first_name: string;
  last_name: string;
  display_name: string;
  role: string;
  locale: string;
  email_verified?: boolean;
  /** Blocked by an admin: cannot sign in. */
  blocked?: boolean;
  blocked_at?: string;
  deleted_at?: string;
  created_at: string;
  crm_object: string;
};

export type AdminCompany = {
  application_id: string;
  venue_id?: string;
  name: LocalizedString;
  status: ApplicationStatus;
  owner_email: string;
  owner_name: string;
  phone: string;
  email: string;
  city_id: string;
  average_check: number;
  cuisine: string[];
  updated_at: string;
  crm_object: string;
};

export type AdminReservationRow = {
  id: string;
  venue_id: string;
  venue_name: LocalizedString;
  table_id: string;
  table_number: number;
  guest_id: string;
  guest_name: string;
  guest_email: string;
  guests: number;
  reserved_for: string;
  status: string;
  source?: string;
  arrival_confirmed_at?: string | null;
  created_at: string;
  crm_object: string;
};

export type AdminOrderRow = {
  id: string;
  session_id: string;
  user_id: string;
  guest_name: string;
  guest_email: string;
  venue_id: string;
  venue_name: LocalizedString;
  items: OrderItem[];
  status: string;
  total: number;
  paid: boolean;
  created_at: string;
  updated_at: string;
};

export type AdminCRMStatus = {
  enabled: boolean;
  healthy: boolean;
  running?: boolean;
  last_success_at?: string;
  last_error_at?: string;
  last_error?: string;
  crm_url: string;
  webhook_configured?: boolean;
  last_webhook_at?: string;
  objects?: string[];
};

export type ProfileChangeRequest = {
  id: string;
  application_id: string;
  /** The venue's name (moderation lists). */
  application_name?: LocalizedString;
  owner_user_id: string;
  /** Owner display name when the admin list resolves it. */
  owner_name?: string;
  /** WITHDRAWN: the owner took it back (BACKEND_TASKS №19). */
  status: "PENDING" | "APPROVED" | "REJECTED" | "WITHDRAWN" | string;
  patch: ApplicationUpdate;
  /**
   * Field diffs "was → became": live for PENDING, journal snapshot for decided
   * requests (BACKEND_TASKS №34).
   */
  changes?: VenueActivityChange[];
  created_at: string;
  /** When it was approved, rejected or withdrawn, and by whom (user id). */
  reviewed_at?: string;
  reviewed_by?: string;
  /** Moderator display name when the admin list resolves it. */
  reviewed_by_name?: string;
  /** The moderator's comment (approval or rejection). */
  note?: string;
};

export async function adminOverview(period?: "7d" | "30d" | "90d"): Promise<AdminOverview> {
  const data = await apiFetch<{ overview: AdminOverview }>("/api/v1/admin/overview", {
    query: period ? { period } : undefined,
  });
  return data.overview;
}

/** Platform audit journal (admin actions, roles/blocks, moderation). */
export async function adminListAudit(
  params: {
    cursor?: string;
    limit?: number;
    from?: string;
    to?: string;
    actor?: string;
    action?: string | string[];
    target_type?: string;
    target_id?: string;
  } = {},
): Promise<PlatformAuditPage> {
  const action = Array.isArray(params.action) ? params.action.filter(Boolean).join(",") : params.action;
  const data = await apiFetch<PlatformAuditPage>("/api/v1/admin/audit", {
    query: {
      cursor: params.cursor,
      limit: params.limit,
      from: params.from,
      to: params.to,
      actor: params.actor,
      action,
      target_type: params.target_type,
      target_id: params.target_id,
    },
  });
  return { audit: data.audit ?? [], ...(data.next_cursor ? { next_cursor: data.next_cursor } : {}) };
}

export async function adminListPeople(): Promise<AdminPerson[]> {
  const data = await apiFetch<{ people: AdminPerson[] }>("/api/v1/admin/people");
  return data.people ?? [];
}

/** Platform role and block of a person (admin only; never oneself or the last admin). */
export async function adminUpdatePerson(id: string, patch: { role?: string; blocked?: boolean; note?: string }): Promise<AdminPerson> {
  const data = await apiFetch<{ person: AdminPerson }>(`/api/v1/admin/people/${encodeURIComponent(id)}`, { method: "PATCH", body: patch });
  return data.person;
}

/** Person card: profile, venues as owner/staff, recent bookings and orders (BACKEND_TASKS №80). */
export type AdminPersonVenue = {
  application_id?: string;
  venue_id?: string;
  name: LocalizedString;
  relation: "owner" | "staff";
  role: string;
  role_title: string;
  status: string;
};

export type AdminPersonReservation = {
  id: string;
  venue_id: string;
  venue_name: LocalizedString;
  table_id: string;
  table_number: number;
  guests: number;
  reserved_for: string;
  status: string;
  cancelled_by?: string;
  created_at: string;
};

export type AdminPersonOrder = {
  id: string;
  venue_id: string;
  venue_name: LocalizedString;
  status: string;
  total: number;
  paid: boolean;
  items_count: number;
  created_at: string;
};

export type AdminPersonCard = {
  person: AdminPerson;
  venues: AdminPersonVenue[];
  reservations: AdminPersonReservation[];
  orders: AdminPersonOrder[];
};

export async function adminGetPerson(id: string): Promise<AdminPersonCard> {
  return apiFetch<AdminPersonCard>(`/api/v1/admin/people/${encodeURIComponent(id)}`);
}

/** How guests can pay now (BACKEND_TASKS №6): `venue` only until an online provider is connected. */
export type PaymentMethods = {
  provider: string;
  methods: Array<"venue" | "online">;
  online_payments: boolean;
  refunds: boolean;
  partial_refunds: boolean;
  deposits: boolean;
};

/** Payment at the venue only: what the site assumes until the API says otherwise. */
export const VENUE_ONLY_PAYMENTS: PaymentMethods = {
  provider: "venue",
  methods: ["venue"],
  online_payments: false,
  refunds: false,
  partial_refunds: false,
  deposits: false,
};

export async function fetchPaymentMethods(): Promise<PaymentMethods> {
  return apiFetch<PaymentMethods>("/api/v1/payments/methods");
}

export type PaymentRefund = {
  id: string;
  payment_id: string;
  amount: number;
  status: "PENDING" | "SUCCEEDED" | "FAILED";
  reason: string;
  failure_reason?: string;
  created_at: string;
};

/** The order's payment for the admin card (BACKEND_TASKS №81). */
export type OrderPayment = {
  id: string | null;
  status: string;
  method: string | null;
  provider: string | null;
  paid_at: string | null;
  check_number: string | null;
  amount: number;
  currency: string;
  refunded_amount: number;
  refundable_amount: number;
  refundable: boolean;
  partial_refunds: boolean;
  /** provider_unavailable: the money was taken at the venue, it cannot be returned online. */
  refund_unavailable_reason: "provider_unavailable" | "not_refundable" | null;
  refunds: PaymentRefund[];
};

export type AdminOrderDetail = Omit<Order, "items"> & {
  items: Array<OrderItem & { line_total: number }>;
  items_count: number;
  guest: { id: string; name: string; email: string; phone?: string } | null;
  payment: OrderPayment;
  session: { id: string; status: string; table_id: string; table_number: number; started_at: string; closed_at?: string } | null;
  reservation: { id: string; status: string; reserved_for: string; guests: number; table_number: number } | null;
};

export async function adminGetOrder(id: string): Promise<AdminOrderDetail> {
  const data = await apiFetch<{ order: AdminOrderDetail }>(`/api/v1/admin/orders/${encodeURIComponent(id)}`);
  return data.order;
}

/** Full refund without `amount`; the key makes a retry return the same refund. */
export async function adminRefundOrder(
  id: string,
  input: { amount?: number; reason: string; idempotency_key: string },
): Promise<{ refund: PaymentRefund; payment: OrderPayment }> {
  return apiFetch(`/api/v1/admin/orders/${encodeURIComponent(id)}/refund`, { method: "POST", body: input });
}

export async function adminListCompanies(): Promise<AdminCompany[]> {
  const data = await apiFetch<{ companies: AdminCompany[] }>("/api/v1/admin/companies");
  return data.companies ?? [];
}

export async function adminListReservations(): Promise<AdminReservationRow[]> {
  const data = await apiFetch<{ reservations: AdminReservationRow[] }>(
    "/api/v1/admin/reservations",
  );
  return data.reservations ?? [];
}

export async function adminListOrders(): Promise<AdminOrderRow[]> {
  const data = await apiFetch<{ orders: AdminOrderRow[] }>("/api/v1/admin/orders");
  return data.orders ?? [];
}

export async function adminCRMStatus(): Promise<AdminCRMStatus> {
  return apiFetch<AdminCRMStatus>("/api/v1/admin/crm/status");
}

export async function adminReconcileCRM(): Promise<void> {
  await apiFetch("/api/v1/admin/integrations/twenty/reconcile", {
    method: "POST",
    body: {},
  });
}

export async function adminListChangeRequests(): Promise<ProfileChangeRequest[]> {
  const data = await apiFetch<{ change_requests: ProfileChangeRequest[] }>(
    "/api/v1/admin/change-requests",
  );
  return data.change_requests ?? [];
}

export async function adminReviewChangeRequest(
  id: string,
  status: "APPROVED" | "REJECTED",
  note?: string,
): Promise<ProfileChangeRequest> {
  const data = await apiFetch<{ change_request: ProfileChangeRequest }>(
    `/api/v1/admin/change-requests/${id}/review`,
    { method: "POST", body: { status, note } },
  );
  return data.change_request;
}



/** The reservation's active preorder (404 when there is none). */
export async function fetchPreorder(reservationId: string): Promise<Order> {
  const data = await apiFetch<{ order: Order }>(`/api/v1/reservations/${reservationId}/preorder`);
  return data.order;
}

/** Creates or replaces the preorder for the guest's reservation; prices are fixed when saved. */
export async function savePreorder(
  reservationId: string,
  items: { menu_item_id: string; qty: number }[],
): Promise<Order> {
  const data = await apiFetch<{ order: Order }>(`/api/v1/reservations/${reservationId}/preorder`, {
    method: "PUT",
    body: { items },
  });
  return data.order;
}

/** Cancels the preorder before the kitchen starts it. */
export async function cancelPreorder(reservationId: string): Promise<Order> {
  const data = await apiFetch<{ order: Order }>(`/api/v1/reservations/${reservationId}/preorder`, {
    method: "DELETE",
  });
  return data.order;
}

export type NotificationKind =
  | "PREORDER_CREATED"
  | "PREORDER_UPDATED"
  | "PREORDER_CANCELLED"
  | "PREORDER_PREPARING"
  | "PREORDER_ADULT_REMOVED"
  | "PREORDER_AGE_REFUSED"
  | "ADULT_GRANTED"
  | "ADULT_REVOKED"
  | "RESERVATION_CANCELLED"
  | "RESERVATION_NO_SHOW"
  | "RESERVATION_PENDING"
  | "RESERVATION_CONFIRMED"
  | "RESERVATION_DECLINED"
  | "WAITLIST_READY"
  | "WAITLIST_EXPIRED"
  | "TABLE_RELEASE_DUE"
  | "TABLE_RELEASE_EXTENDED"
  | "OWNERSHIP_TRANSFER_OFFERED"
  | "OWNERSHIP_TRANSFER_CANCELLED"
  | "OWNERSHIP_TRANSFER_ACCEPTED"
  | "OWNERSHIP_TRANSFER_DECLINED"
  | "APPLICATION_APPROVED"
  | "APPLICATION_REJECTED"
  | "APPLICATION_PUBLISHED"
  | "CHANGE_REQUEST_APPROVED"
  | "CHANGE_REQUEST_REJECTED"
  | "VENUE_SUSPENDED"
  | "VENUE_RESTORED"
  | "BOOKING_PAUSED_BY_ADMIN"
  | "BOOKING_RESUMED_BY_ADMIN"
  | "STAFF_INVITED"
  | "STAFF_INVITE_ACCEPTED"
  | "STAFF_INVITE_DECLINED"
  | "STAFF_JOIN_REQUESTED"
  | "STAFF_JOIN_APPROVED";

/** In-app notification (GET /me/notifications, live via /me/notifications/stream). */
export type AppNotification = {
  id: string;
  user_id: string;
  kind: NotificationKind | string;
  venue_id?: string;
  venue_name?: LocalizedString;
  reservation_id?: string;
  order_id?: string;
  /** Moderation notifications (BACKEND_TASKS №76): the application and the reason or note. */
  application_id?: string;
  note?: string;
  /** SHIFT_* and STAFF_*: the person the notification is about. */
  staff_name?: string;
  at?: string;
  created_at: string;
  read_at?: string;
};

export async function fetchNotifications(limit = 30): Promise<{ notifications: AppNotification[]; unread: number }> {
  const data = await apiFetch<{ notifications: AppNotification[]; unread: number }>("/api/v1/me/notifications", {
    query: { limit },
  });
  return { notifications: data.notifications ?? [], unread: data.unread ?? 0 };
}

/** Marks the given notifications read (all when `ids` is omitted); returns the new unread count. */
export async function markNotificationsRead(ids?: string[]): Promise<number> {
  const data = await apiFetch<{ unread: number }>("/api/v1/me/notifications/read", {
    method: "POST",
    body: ids ? { ids } : {},
  });
  return data.unread ?? 0;
}

/**
 * Opens the live notification stream (Server-Sent Events over fetch, so the Bearer
 * token goes in a header). Resolves when the stream ends; rejects on HTTP errors.
 */
export async function openNotificationStream(
  onEvent: (event: string, data: string) => void,
  signal: AbortSignal,
): Promise<void> {
  const token = getToken();
  if (!token) throw new ApiError(401, "unauthorized");
  const url = new URL(`${API_URL}/api/v1/me/notifications/stream`, window.location.origin);
  const res = await fetch(url.toString(), {
    headers: { Accept: "text/event-stream", Authorization: `Bearer ${token}` },
    cache: "no-store",
    signal,
  });
  if (!res.ok || !res.body) throw new ApiError(res.status, `http_${res.status}`);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  const parser = createSseParser(onEvent);
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    parser(value);
  }
}

/** Incremental text/event-stream parser: feed it chunks, it calls `onEvent` per complete event. */
export function createSseParser(onEvent: (event: string, data: string) => void): (chunk: string) => void {
  let buffer = "";
  return (chunk) => {
    buffer += chunk.replace(/\r\n/g, "\n");
    let end = buffer.indexOf("\n\n");
    while (end !== -1) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (!line || line.startsWith(":")) continue;
        const colon = line.indexOf(":");
        const field = colon === -1 ? line : line.slice(0, colon);
        const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
        if (field === "event") event = value;
        else if (field === "data") data.push(value);
      }
      if (data.length) onEvent(event, data.join("\n"));
      end = buffer.indexOf("\n\n");
    }
  };
}

export type PreorderMenuItem = MenuItem & {
  orderable: boolean;
  blocked_reason?: "stopped" | "age_verification_required" | string;
};

/** Venue menu as the current guest may preorder it (18+ blocked without verification). */
export async function fetchPreorderMenu(venueId: string): Promise<PreorderMenuItem[]> {
  const data = await apiFetch<{ menu: PreorderMenuItem[] }>(`/api/v1/me/venues/${venueId}/preorder-menu`);
  return data.menu ?? [];
}

/** Uploads a profile photo (JPEG/PNG/WebP ≤ 5 MB); the server stores a 512 px square JPEG. */
export async function uploadAvatar(file: File): Promise<User> {
  const token = getToken();
  const form = new FormData();
  form.append("file", file);
  const url = new URL(`${API_URL}/api/v1/me/avatar`, window.location.origin);
  const res = await fetch(url.toString(), {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
  });
  if (!res.ok) {
    let code = `http_${res.status}`;
    try {
      const err = (await res.json()) as { error?: string };
      if (err.error) code = err.error;
    } catch {
      /* ignore */
    }
    throw new ApiError(res.status, code);
  }
  return ((await res.json()) as { user: User }).user;
}

export async function deleteAvatar(): Promise<User> {
  const data = await apiFetch<{ user: User }>("/api/v1/me/avatar", { method: "DELETE" });
  return data.user;
}

/** GDPR account deletion (guests). Errors: wrong_password, role_not_allowed. */
export async function deleteAccount(password: string): Promise<{ deleted: boolean; cancelled_reservations: number }> {
  // An account created with Google without a password sends none.
  return apiFetch("/api/v1/me", { method: "DELETE", body: password ? { password } : {} });
}

/** Requests to Seatiko support (TWENTY_PLAN T4); the team answers by e-mail and sets the status in the CRM. */
export type SupportTopic = "BOOKING" | "COMPLAINT" | "VENUE" | "ACCOUNT" | "OTHER";
export type SupportRequest = {
  id: string;
  topic: SupportTopic;
  message: string;
  status: "NEW" | "IN_PROGRESS" | "RESOLVED";
  email: string;
  venue_id?: string;
  reservation_id?: string;
  created_at: string;
  resolved_at?: string;
};
export type SupportInput = {
  topic: SupportTopic;
  message: string;
  venue_id?: string;
  reservation_id?: string;
  page_url?: string;
  locale?: string;
};

/** Signed in: the account's e-mail; otherwise `email` (and `name`) is where the answer goes. */
export async function sendSupportRequest(input: SupportInput & { email?: string; name?: string }): Promise<SupportRequest> {
  const signedIn = Boolean(getToken());
  const { email, name, reservation_id, ...rest } = input;
  const body = signedIn ? { ...rest, reservation_id } : { ...rest, email, name };
  const data = await apiFetch<{ support_request: SupportRequest }>(signedIn ? "/api/v1/support" : "/api/v1/public/support", {
    method: "POST",
    body,
    auth: signedIn,
  });
  return data.support_request;
}

export async function listMySupportRequests(): Promise<SupportRequest[]> {
  const data = await apiFetch<{ support_requests: SupportRequest[] }>("/api/v1/me/support");
  return data.support_requests ?? [];
}

/** Pay and venue finance (BACKEND_TASKS №74): amounts in MDL. A management calculation, not a payslip. */
export type PayType = "HOURLY" | "PER_SHIFT" | "MONTHLY" | "NONE";
export type CommissionBasis = "NONE" | "PERSONAL_SALES" | "SHIFT_SALES" | "VENUE_SALES";
export type PayAdjustmentKind = "BONUS" | "BONUS_REDUCTION" | "ADVANCE" | "DEDUCTION_LEGAL" | "OTHER";
export type PayRule = {
  id: string;
  role?: string;
  staff_id?: string;
  pay_type: PayType;
  rate_mdl: number;
  commission_basis: CommissionBasis;
  commission_pct: number;
  overtime_rate: number;
  night_bonus: number;
  holiday_rate: number;
  valid_from: string;
};
export type PayAdjustment = { id: string; staff_id: string; day: string; kind: PayAdjustmentKind; amount_mdl: number; reason: string };
export type PayWarning = "NO_RULE" | "UNMARKED_SHIFTS" | "BELOW_MIN_WAGE";
export type PayLine = {
  staff_id: string;
  name: string;
  role: string;
  pay_type: PayType | null;
  shifts: number;
  unmarked_shifts: number;
  hours: number;
  base: number;
  sales_base: number;
  commission: number;
  bonus: number;
  bonus_reduction: number;
  other: number;
  gross: number;
  advance: number;
  legal_deductions: number;
  due_before_tax: number;
  cas_employer?: number;
  employer_cost?: number;
  warnings: PayWarning[];
};
export type PayrollReport = {
  period: { from: string; to: string; days: number };
  lines: PayLine[];
  summary: { people: number; hours: number; gross: number; cas_employer: number; employer_cost: number; advance: number; due_before_tax: number; unmarked_shifts: number };
  finance: {
    revenue: number;
    revenue_orders: number;
    revenue_manual: number;
    orders: number;
    labor_cost: number;
    labor_pct: number | null;
    revenue_per_labor_hour: number | null;
    avg_check_per_order: number | null;
    avg_check_per_guest: number | null;
  };
  rates: { cas: number; minWageHour: number; minWageMonth: number };
};
export type PayPeriod = { id: string; from: string; to: string; status: "DRAFT" | "LOCKED" | "EXPORTED"; locked_at?: string; exported_at?: string; export_count: number };
export type PayRuleInput = Omit<PayRule, "id" | "overtime_rate" | "night_bonus" | "holiday_rate"> & Partial<Pick<PayRule, "overtime_rate" | "night_bonus" | "holiday_rate">>;

const payPath = (venueId: string, path: string) => `/api/v1/restaurant/venues/${venueId}/payroll${path}`;
type PayRange = { from: string; to: string };

export async function fetchPayrollReport(venueId: string, range: PayRange): Promise<PayrollReport> {
  return apiFetch<PayrollReport>(payPath(venueId, "/report"), { query: range });
}
export async function listPayRules(venueId: string): Promise<PayRule[]> {
  return (await apiFetch<{ rules: PayRule[] }>(payPath(venueId, "/rules"))).rules ?? [];
}
export async function createPayRule(venueId: string, input: PayRuleInput): Promise<PayRule> {
  return (await apiFetch<{ rule: PayRule }>(payPath(venueId, "/rules"), { method: "POST", body: input })).rule;
}
export async function deletePayRule(venueId: string, ruleId: string): Promise<void> {
  await apiFetch(payPath(venueId, `/rules/${ruleId}`), { method: "DELETE" });
}
export async function listPayAdjustments(venueId: string, range: PayRange): Promise<PayAdjustment[]> {
  return (await apiFetch<{ adjustments: PayAdjustment[] }>(payPath(venueId, "/adjustments"), { query: range })).adjustments ?? [];
}
export async function createPayAdjustment(venueId: string, input: Omit<PayAdjustment, "id">): Promise<PayAdjustment> {
  return (await apiFetch<{ adjustment: PayAdjustment }>(payPath(venueId, "/adjustments"), { method: "POST", body: input })).adjustment;
}
export async function deletePayAdjustment(venueId: string, adjustmentId: string): Promise<void> {
  await apiFetch(payPath(venueId, `/adjustments/${adjustmentId}`), { method: "DELETE" });
}
export async function markShiftsWorkedAsPlanned(venueId: string, range: PayRange): Promise<number> {
  return (await apiFetch<{ marked: number }>(payPath(venueId, "/shifts/worked-as-planned"), { method: "POST", query: range })).marked;
}
export async function listRevenueDays(venueId: string, range: PayRange): Promise<Array<{ day: string; amount_mdl: number; note: string }>> {
  return (await apiFetch<{ days: Array<{ day: string; amount_mdl: number; note: string }> }>(payPath(venueId, "/revenue"), { query: range })).days ?? [];
}
export async function setRevenueDay(venueId: string, day: string, amount: number | null, note = ""): Promise<void> {
  await apiFetch(payPath(venueId, `/revenue/${day}`), { method: "PUT", body: { amount_mdl: amount, note } });
}
export async function listPayPeriods(venueId: string): Promise<PayPeriod[]> {
  return (await apiFetch<{ periods: PayPeriod[] }>(payPath(venueId, "/periods"))).periods ?? [];
}
export async function createPayPeriod(venueId: string, range: PayRange): Promise<PayPeriod> {
  return (await apiFetch<{ period: PayPeriod }>(payPath(venueId, "/periods"), { method: "POST", query: range })).period;
}
export async function lockPayPeriod(venueId: string, periodId: string, action: "lock" | "unlock"): Promise<PayPeriod> {
  return (await apiFetch<{ period: PayPeriod }>(payPath(venueId, `/periods/${periodId}/${action}`), { method: "POST" })).period;
}
/** Downloads the accountant's CSV (accruals or timesheet) of a locked period. */
export async function downloadPayExport(venueId: string, periodId: string, kind: "accruals" | "timesheet"): Promise<void> {
  const url = new URL(`${API_URL}${payPath(venueId, `/periods/${periodId}/export`)}`, window.location.origin);
  url.searchParams.set("kind", kind);
  const res = await fetch(url.toString(), { headers: { Authorization: `Bearer ${getToken() ?? ""}` }, cache: "no-store" });
  if (!res.ok) {
    let code = `http_${res.status}`;
    try {
      code = ((await res.json()) as { error?: string }).error ?? code;
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, code);
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? `seatiko-${kind}.csv`;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(await res.blob());
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}
/** A staff member's own lines in closed periods. */
export async function fetchMyPayslips(venueId: string): Promise<Array<{ period: PayPeriod; line: PayLine }>> {
  return (await apiFetch<{ payslips: Array<{ period: PayPeriod; line: PayLine }> }>("/api/v1/staff/payroll", { query: { venue_id: venueId } })).payslips ?? [];
}
