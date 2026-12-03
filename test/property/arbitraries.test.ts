// Feature: spice-rewind, Property 0: shared arbitraries generate consistent models; shuffling preserves pins
// **Validates: Requirements 17.2, 17.3, 17.4, 17.5**
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { netlistModelArb, shuffleModel, shuffleSeedArb, renameDesignators, pinKey } from './arbitraries';

describe('arbitraries sanity', () => {
  it('generates internally consistent models', () => {
    fc.assert(
      fc.property(netlistModelArb(), (m) => {
        const ds = new Set(m.components.map((c) => c.designator));
        expect(ds.size).toBe(m.components.length);
        expect(new Set(m.nets.map((n) => n.name)).size).toBe(m.nets.length);
        const seen = new Set<string>();
        for (const n of m.nets) {
          for (const p of n.pins) {
            expect(ds.has(p.designator)).toBe(true);
            expect(seen.has(pinKey(p))).toBe(false);
            seen.add(pinKey(p));
          }
        }
      }),
      { numRuns: 100 },
    );
  });

  it('shuffling preserves the multiset of pins; renaming is injective', () => {
    fc.assert(
      fc.property(netlistModelArb(), shuffleSeedArb(), fc.integer({ min: 1000, max: 5000 }), (m, seed, off) => {
        const pins = (x: typeof m) => x.nets.flatMap((n) => n.pins.map((p) => `${n.name}|${pinKey(p)}`)).sort();
        const s = shuffleModel(m, seed);
        expect(pins(s)).toEqual(pins(m));
        expect(s.components.length).toBe(m.components.length);
        const r = renameDesignators(m, off);
        expect(new Set(r.map.values()).size).toBe(r.map.size);
      }),
      { numRuns: 100 },
    );
  });
});
