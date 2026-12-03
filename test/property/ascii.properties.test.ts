// Feature: spice-rewind, Property 10: ASCII view
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { buildAsciiView } from '../../src/core/asciiView';
import { netlistModelArb } from './arbitraries';

const NUM_RUNS = 200;

describe('Feature: spice-rewind, Property 10: ASCII view uses only printable ASCII', () => {
  // **Validates: Requirements 19.6**
  it('every character is printable ASCII or a newline, for every component and net, even with non-ASCII values', () => {
    fc.assert(
      fc.property(netlistModelArb(), fc.constantFrom('微控制器', '10 µF', '4.7 kΩ', 'ünï'), (base, odd) => {
        // Put a non-ASCII value and part type on the first component so replacement is exercised.
        const model = {
          ...base,
          components: base.components.map((c, i) => (i === 0 ? { ...c, value: odd, partType: odd } : c)),
        };
        const selections = [
          ...model.components.map((c) => ({ kind: 'component' as const, id: c.designator })),
          ...model.nets.map((n) => ({ kind: 'net' as const, id: n.name })),
        ];
        expect(selections.length).toBeGreaterThan(0);
        for (const selection of selections) {
          const r = buildAsciiView(model, selection);
          expect(r.ok).toBe(true);
          if (!r.ok) continue;
          for (const ch of r.value) {
            const code = ch.codePointAt(0) as number;
            expect(code === 10 || (code >= 0x20 && code <= 0x7e)).toBe(true);
          }
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});