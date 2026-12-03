// Feature: spice-rewind, Properties 1-4: canonical SPICE generation
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { generateSpice } from '../../src/core/generateSpice';
import { naturalSort } from '../../src/core/naturalSort';
import { parseSpice } from '../../src/core/parseSpice';
import { isGroundNet } from '../../src/core/rules';
import { netlistModelArb, shuffleModel, shuffleSeedArb } from './arbitraries';

const NUM_RUNS = 200;

/** Component lines of a canonical SPICE text (everything that is not a `*` header line). */
function bodyLines(spice: string): string[] {
  return spice.split('\n').filter((l) => l !== '' && !l.startsWith('*'));
}

describe('Feature: spice-rewind, Property 1: SPICE generation is order-independent', () => {
  // **Validates: Requirements 4.4**
  it('listing components, nets or pins in any order gives byte-identical output', () => {
    fc.assert(
      fc.property(netlistModelArb(), shuffleSeedArb(), (model, seed) => {
        expect(generateSpice(shuffleModel(model, seed))).toBe(generateSpice(model));
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('Feature: spice-rewind, Property 2: SPICE generation is idempotent under reparse', () => {
  // **Validates: Requirements 4.6**
  it('regenerating from the parsed canonical SPICE reproduces it exactly', () => {
    fc.assert(
      fc.property(netlistModelArb(), (model) => {
        const first = generateSpice(model);
        const parsed = parseSpice(first);
        expect(parsed.ok).toBe(true);
        if (parsed.ok) expect(generateSpice(parsed.value)).toBe(first);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('Feature: spice-rewind, Property 3: Ground nets collapse to node 0', () => {
  // **Validates: Requirements 4.3**
  it('every pin on a ground net prints as 0 and no ground net name appears in the body', () => {
    fc.assert(
      fc.property(netlistModelArb(), (model) => {
        const lines = new Map<string, string[]>();
        for (const l of bodyLines(generateSpice(model))) lines.set(l.split(' ')[0] as string, l.split(' '));
        // pins of each component in the order the generator prints them
        const pinsOf = new Map<string, Map<string, string>>();
        for (const net of model.nets) {
          for (const p of net.pins) {
            const m = pinsOf.get(p.designator) ?? new Map<string, string>();
            m.set(p.pinId, net.name);
            pinsOf.set(p.designator, m);
          }
        }
        for (const [designator, pins] of pinsOf) {
          const fields = lines.get(designator) as string[];
          const nodes = fields.slice(1, -2);
          const order = naturalSort([...pins.keys()]);
          order.forEach((pinId, i) => {
            if (isGroundNet(pins.get(pinId))) expect(nodes[i]).toBe('0');
          });
        }
        for (const fields of lines.values()) {
          for (const node of fields.slice(1, -2)) {
            expect(['GND', 'AGND', 'PGND', 'DGND']).not.toContain(node.toUpperCase());
          }
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('Feature: spice-rewind, Property 4: Every emitted field is a single token', () => {
  // **Validates: Requirements 4.8**
  it('each component line has exactly designator + one node per pin + value + footprint fields', () => {
    fc.assert(
      fc.property(netlistModelArb(), (model) => {
        const pinCount = new Map<string, Set<string>>();
        for (const net of model.nets) {
          for (const p of net.pins) {
            const s = pinCount.get(p.designator) ?? new Set<string>();
            s.add(p.pinId);
            pinCount.set(p.designator, s);
          }
        }
        const lines = bodyLines(generateSpice(model));
        expect(lines).toHaveLength(model.components.length);
        for (const line of lines) {
          const fields = line.split(' ');
          const designator = fields[0] as string;
          // A value such as "my value" must stay one field, so the count never depends on spaces inside values.
          expect(fields.length).toBe(1 + (pinCount.get(designator)?.size ?? 0) + 2);
          for (const f of fields) expect(f).not.toMatch(/\s/);
          expect(fields.every((f) => f.length > 0)).toBe(true);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});