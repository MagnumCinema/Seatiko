import type { FloorLayout } from '../../../database/schema/catalog.js';

/** 0 or 90: how a table is turned on the floor plan (the layout's `rot`, by table number; BACKEND_TASKS №28). */
export const tableRotation = (layout: FloorLayout | null | undefined, number: number): 0 | 90 => (layout?.rot?.[String(number)] === 90 ? 90 : 0);
