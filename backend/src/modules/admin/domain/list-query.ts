import { badRequest } from '../../../core/errors/domain-error.js';

/** The longest page an admin list returns at once (BACKEND_TASKS №75). */
export const MAX_ADMIN_PAGE = 200;

/** Search and paging of one admin list: `q`, a filter per list, `limit` and an opaque `cursor`. */
export type ListQuery = {
  /** Trimmed text to look for ('' = no search). */
  q: string;
  /** Rows to return; undefined = all of them (the console before №75 loads whole lists). */
  limit?: number;
  /** Rows to skip, decoded from `cursor`. */
  offset: number;
};

/** Raw query string values (Express gives a string, an array for repeated keys, or nothing). */
export type RawQuery = Record<string, unknown>;

/** One value of a query parameter; repeated keys are refused. */
export function queryValue(raw: RawQuery, key: string): string | undefined {
  const v = raw[key];
  if (v === undefined) return undefined;
  if (typeof v !== 'string') throw badRequest(`invalid_${key}`);
  return v;
}

/** `cursor` is the offset of the next row, as returned in `next_cursor`. */
export function parseListQuery(raw: RawQuery): ListQuery {
  const q = (queryValue(raw, 'q') ?? '').trim().slice(0, 200);
  const limitRaw = queryValue(raw, 'limit');
  let limit: number | undefined;
  if (limitRaw !== undefined && limitRaw !== '') {
    if (!/^\d+$/.test(limitRaw)) throw badRequest('invalid_limit');
    limit = Number(limitRaw);
    if (limit < 1 || limit > MAX_ADMIN_PAGE) throw badRequest('invalid_limit');
  }
  const cursor = queryValue(raw, 'cursor');
  let offset = 0;
  if (cursor) {
    if (!/^\d{1,9}$/.test(cursor)) throw badRequest('invalid_cursor');
    offset = Number(cursor);
  }
  return { q, limit, offset };
}

/** A filter that must be one of `allowed` (case-insensitive); comma-separated values for several. */
export function parseEnumFilter<T extends string>(raw: RawQuery, key: string, allowed: readonly T[]): T[] {
  const value = queryValue(raw, key);
  if (!value) return [];
  const out: T[] = [];
  for (const part of value.split(',')) {
    const v = part.trim();
    if (!v) continue;
    const hit = allowed.find((a) => a.toLowerCase() === v.toLowerCase());
    if (!hit) throw badRequest(`invalid_${key}`);
    if (!out.includes(hit)) out.push(hit);
  }
  return out;
}

/** `total` and the cursor of the next page (null on the last one). */
export function pageInfo(total: number, query: ListQuery, returned: number): { total: number; next_cursor: string | null } {
  const next = query.offset + returned;
  return { total, next_cursor: query.limit !== undefined && returned > 0 && next < total ? String(next) : null };
}

/** The pattern of an ILIKE search for `q`, its wildcards escaped. */
export function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}
