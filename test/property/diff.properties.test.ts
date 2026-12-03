// Feature: spice-rewind, Properties 5-7: diff
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { diffModels, isDiffEmpty } from '../../src/core/diff';
import type { DiffMode, DiffReport } from '../../src/core/diff';
import { mutateModel, netlistModelArb, renameDesignators, shuffleSeedArb } from './arbitraries';

const NUM_RUNS = 200;

function diff(a: Parameters<typeof diffModels>[0], b: Parameters<typeof diffModels>[1], mode: DiffMode): DiffReport {
  const r = diffModels(a, b, mode);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

describe('Feature: spice-rewind, Property 5: Diff of a model with itself is empty', () => {
  // **Validates: Requirements 6.8**
  it.each<DiffMode>(['designator', 'topology'])('%s mode reports nothing for identical models', (mode) => {
    fc.assert(
      fc.property(netlistModelArb(), (model) => {
        expect(isDiffEmpty(diff(model, model, mode))).toBe(true);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('Feature: spice-rewind, Property 6: Diff is symmetric under input swap', () => {
  // **Validates: Requirements 6.9**
  it('swapping the inputs swaps added/removed and reverses every rewire and value change', () => {
    let nonEmpty = 0;
    let withRewire = 0;
    fc.assert(
      fc.property(netlistModelArb(), shuffleSeedArb(), (a, seed) => {
        const b = mutateModel(a, seed);
        const ab = diff(a, b, 'designator');
        const ba = diff(b, a, 'designator');
        if (!isDiffEmpty(ab)) nonEmpty++;
        if (ab.rewired.length > 0) withRewire++;
        const des = (x: { designator: string }[]) => x.map((c) => c.designator).sort();
        expect(des(ba.added)).toEqual(des(ab.removed));
        expect(des(ba.removed)).toEqual(des(ab.added));
        const key = (r: { designator: string; pinId: string; from: string; to: string }) =>
          `${r.designator}|${r.pinId}|${r.from}|${r.to}`;
        const reversed = ab.rewired.map((r) => key({ ...r, from: r.to, to: r.from })).sort();
        expect(ba.rewired.map(key).sort()).toEqual(reversed);
        const ckey = (c: { designator: string; field: string; from: string; to: string }) =>
          `${c.designator}|${c.field}|${c.from}|${c.to}`;
        expect(ba.changed.map(ckey).sort()).toEqual(ab.changed.map((c) => ckey({ ...c, from: c.to, to: c.from })).sort());
      }),
      { numRuns: NUM_RUNS },
    );
    // Guard against a vacuous property: most generated pairs must really differ.
    expect(nonEmpty).toBeGreaterThan(NUM_RUNS * 0.5);
    expect(withRewire).toBeGreaterThan(5);
  });
});

describe('Feature: spice-rewind, Property 7: Topology mode is invariant under consistent renaming', () => {
  // **Validates: Requirements 6.2, 6.10**
  it('renaming every designator consistently produces an empty topology diff', () => {
    fc.assert(
      fc.property(netlistModelArb(), fc.integer({ min: 1000, max: 5000 }), (model, offset) => {
        const renamed = renameDesignators(model, offset).model;
        expect(isDiffEmpty(diff(model, renamed, 'topology'))).toBe(true);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});