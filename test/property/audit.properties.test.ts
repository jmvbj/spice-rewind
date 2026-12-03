// Feature: spice-rewind, Properties 8, 9 and 11: audit
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { audit } from '../../src/core/audit';
import type { Severity } from '../../src/core/audit';
import { generateSpice } from '../../src/core/generateSpice';
import { parseSpice } from '../../src/core/parseSpice';
import { DEFAULT_RULES } from '../../src/core/rules';
import type { RuleTable } from '../../src/core/rules';
import { GROUND_NAMES, NAMED_NETS, POWER_NAMES, netlistModelArb } from './arbitraries';

const NUM_RUNS = 200;
const SEVERITY_RANK: Record<Severity, number> = { error: 0, warn: 1, info: 2 };

const ruleTableArb = (): fc.Arbitrary<RuleTable> =>
  fc.record({
    powerNetPatterns: fc.subarray([...POWER_NAMES, 'LDO*', 'DVDD', 'V*'], { minLength: 0 }),
    minDecoupling: fc.integer({ min: 0, max: 4 }),
  });

describe('Feature: spice-rewind, Property 8: Audit findings are sorted', () => {
  // **Validates: Requirements 7.12**
  it('findings are ordered by severity (error, warn, info) and then by rule id', () => {
    let multi = 0;
    let severities = new Set<string>();
    fc.assert(
      fc.property(netlistModelArb(), ruleTableArb(), (model, rules) => {
        const out = audit(model, rules);
        if (out.length > 1) multi++;
        severities = new Set([...severities, ...out.map((f) => f.severity)]);
        for (let i = 1; i < out.length; i++) {
          const a = out[i - 1]!;
          const b = out[i]!;
          const bySeverity = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
          expect(bySeverity <= 0).toBe(true);
          if (bySeverity === 0) expect(a.ruleId <= b.ruleId).toBe(true);
        }
      }),
      { numRuns: NUM_RUNS },
    );
    // Guard against a vacuous property: many outputs have several findings, and at least two severities occur.
    expect(multi).toBeGreaterThan(NUM_RUNS * 0.3);
    expect(severities.size).toBeGreaterThanOrEqual(2);
  });
});

describe('Feature: spice-rewind, Property 9: Changed-nets filter never widens results', () => {
  // **Validates: Requirements 7.10**
  // Only plainly named nets are chosen: their SPICE name equals their netlist name.
  const plainNets = [...POWER_NAMES, ...NAMED_NETS];

  it('every filtered finding touches a changed net and is one of the unfiltered findings', () => {
    let kept = 0;
    let dropped = 0;
    fc.assert(
      fc.property(netlistModelArb(), ruleTableArb(), fc.subarray(plainNets), (model, rules, changed) => {
        const all = audit(model, rules);
        const set = new Set(changed);
        const filtered = audit(model, rules, set);
        kept += filtered.length;
        dropped += all.length - filtered.length;
        for (const f of filtered) {
          expect(f.nets.some((n) => set.has(n))).toBe(true);
          expect(all).toContainEqual(f);
        }
        expect(filtered.length).toBeLessThanOrEqual(all.length);
      }),
      { numRuns: NUM_RUNS },
    );
    // Guard against a vacuous property: the filter keeps some findings and removes others.
    expect(kept).toBeGreaterThan(0);
    expect(dropped).toBeGreaterThan(0);
  });

  it('also holds when ground and auto-named nets are among the changed nets', () => {
    fc.assert(
      fc.property(netlistModelArb(), fc.subarray([...GROUND_NAMES, ...plainNets, '$1N1', '$1N2', '$1N3']), (model, changed) => {
        const all = audit(model, DEFAULT_RULES);
        for (const f of audit(model, DEFAULT_RULES, new Set(changed))) expect(all).toContainEqual(f);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('Feature: spice-rewind, Property 11: Audit depends only on the canonical SPICE text', () => {
  // Added after the design: the audit reads only what the SPICE text contains (no pin names, no pin numbers).
  it('a netlist and the model re-read from its SPICE text give identical findings', () => {
    fc.assert(
      fc.property(netlistModelArb(), ruleTableArb(), (model, rules) => {
        const reread = parseSpice(generateSpice(model));
        expect(reread.ok).toBe(true);
        if (reread.ok) expect(audit(reread.value, rules)).toEqual(audit(model, rules));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('pin names never change the findings', () => {
    fc.assert(
      fc.property(netlistModelArb(), (model) => {
        const named = {
          ...model,
          nets: model.nets.map((n) => ({ ...n, pins: n.pins.map((p) => ({ ...p, partPinName: `${p.designator}-SDA` })) })),
        };
        expect(audit(named, DEFAULT_RULES)).toEqual(audit(model, DEFAULT_RULES));
      }),
      { numRuns: NUM_RUNS },
    );
  });
});