// The floor plan around the tables (BACKEND_TASKS №28): bar, kitchen and entrance per zone and the
// tables turned by 90°, in the web editor's format (seatiko/apps/web/src/lib/floor-layout.ts).
import { z } from 'zod';
import type { FloorLayout, FloorRect } from '../../../database/schema/index.js';
import { normalizeZone } from '../../waitlist/waitlist.service.js';

const fraction = z.number().finite().min(0).max(1);
const rect = z
  .object({ x: fraction, y: fraction, w: fraction.gt(0), h: fraction.gt(0) })
  .refine((r) => r.x + r.w <= 1.000001 && r.y + r.h <= 1.000001, { message: 'outside_hall' });
const zone = z.object({
  bar: rect.nullable(),
  kitchen: rect.nullable(),
  entrance: z.object({ side: z.enum(['top', 'right', 'bottom', 'left']), at: fraction }),
});

/** At most this many zones in one layout (hall, terrace, street and a few of the owner's). */
export const MAX_LAYOUT_ZONES = 12;

/** What PUT …/tables accepts as `layout`: numbers are fractions 0..1 of the 16:10 hall, `rot` holds only 90. */
export const floorLayoutSchema = z.object({
  v: z.literal(1),
  zones: z
    .record(z.string().min(1).max(32), zone)
    .refine((zones) => Object.keys(zones).length <= MAX_LAYOUT_ZONES, { message: 'too_many_zones' }),
  rot: z.record(z.string().regex(/^[1-9]\d{0,2}$/), z.literal(90)).optional(),
});

/**
 * The layout as stored: zone names normalised like table zones, rotation kept only for tables that
 * exist (by number), numbers rounded to 6 digits as the editor writes them.
 */
export function normalizeLayout(layout: z.infer<typeof floorLayoutSchema>, tableNumbers: number[]): FloorLayout {
  const round = (v: number) => Math.round(v * 1e6) / 1e6;
  const box = (r: FloorRect | null): FloorRect | null => (r ? { x: round(r.x), y: round(r.y), w: round(r.w), h: round(r.h) } : null);
  const zones: FloorLayout['zones'] = {};
  for (const [name, z] of Object.entries(layout.zones)) {
    zones[normalizeZone(name)] = { bar: box(z.bar), kitchen: box(z.kitchen), entrance: { side: z.entrance.side, at: round(z.entrance.at) } };
  }
  const numbers = new Set(tableNumbers);
  const rotated = Object.keys(layout.rot ?? {})
    .map(Number)
    .filter((n) => numbers.has(n))
    .sort((a, b) => a - b);
  return { v: 1, zones, ...(rotated.length ? { rot: Object.fromEntries(rotated.map((n) => [String(n), 90 as const])) } : {}) };
}

/** A stored layout after the tables changed: rotation of tables that are gone is dropped. */
export function pruneRotation(layout: FloorLayout | null | undefined, tableNumbers: number[]): FloorLayout | null {
  if (!layout) return null;
  return normalizeLayout(layout, tableNumbers);
}

export { tableRotation } from '../../catalog/domain/table-rotation.js';
