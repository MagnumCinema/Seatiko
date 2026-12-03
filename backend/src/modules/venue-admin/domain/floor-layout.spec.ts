import { floorLayoutSchema, normalizeLayout, pruneRotation, tableRotation } from './floor-layout.js';

const layout = {
  v: 1 as const,
  zones: {
    Зал: { bar: { x: 0.1, y: 0.1, w: 0.2, h: 0.15 }, kitchen: null, entrance: { side: 'bottom' as const, at: 0.75 } },
    terrace: { bar: null, kitchen: { x: 0.7, y: 0.05, w: 0.25, h: 0.2 }, entrance: { side: 'left' as const, at: 0.1234567 } },
  },
  rot: { '1': 90 as const, '5': 90 as const },
};

describe('floor layout (BACKEND_TASKS №28)', () => {
  it('accepts the editor format and refuses anything else', () => {
    expect(floorLayoutSchema.safeParse(layout).success).toBe(true);
    expect(floorLayoutSchema.safeParse({ ...layout, v: 2 }).success).toBe(false);
    expect(floorLayoutSchema.safeParse({ ...layout, rot: { '1': 180 } }).success).toBe(false);
    expect(floorLayoutSchema.safeParse({ ...layout, rot: { abc: 90 } }).success).toBe(false);
    const box = (bar: unknown) => ({ v: 1, zones: { hall: { bar, kitchen: null, entrance: { side: 'top', at: 0.5 } } } });
    expect(floorLayoutSchema.safeParse(box({ x: 0.1, y: 0.1, w: 0, h: 0.1 })).success).toBe(false);
    expect(floorLayoutSchema.safeParse(box({ x: 0.9, y: 0.1, w: 0.2, h: 0.1 })).success).toBe(false);
    expect(floorLayoutSchema.safeParse(box({ x: -0.1, y: 0.1, w: 0.2, h: 0.1 })).success).toBe(false);
    expect(floorLayoutSchema.safeParse({ v: 1, zones: { hall: { bar: null, kitchen: null, entrance: { side: 'north', at: 0.5 } } } }).success).toBe(false);
  });

  it('normalises zone names, rounds numbers and keeps the turn of existing tables only', () => {
    const stored = normalizeLayout(layout, [1, 2, 3]);
    expect(Object.keys(stored.zones)).toEqual(['hall', 'terrace']);
    expect(stored.zones.terrace.entrance.at).toBe(0.123457);
    expect(stored.rot).toEqual({ '1': 90 });
    expect(tableRotation(stored, 1)).toBe(90);
    expect(tableRotation(stored, 2)).toBe(0);
    expect(pruneRotation(stored, [2])?.rot).toBeUndefined();
    expect(pruneRotation(null, [1])).toBeNull();
  });
});
