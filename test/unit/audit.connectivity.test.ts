import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { audit, parseResistance } from '../../src/core/audit';
import { DEFAULT_RULES } from '../../src/core/rules';
import { parseProtel } from '../../src/core/parseProtel';
import type { Component, NetlistModel } from '../../src/core/types';

function comp(designator: string, value?: string, footprint = 'R0603'): Component {
  const c: Component = { designator, partType: 'X', footprint, properties: {} };
  if (value !== undefined) c.value = value;
  return c;
}

function model(components: Component[], nets: Record<string, string[]>): NetlistModel {
  return {
    sourceName: 't',
    format: 'protel',
    components,
    nets: Object.entries(nets).map(([name, pins]) => ({
      name,
      pins: pins.map((p) => {
        const [d, id] = p.split('-');
        return { designator: d as string, pinId: id as string };
      }),
    })),
  };
}

const ids = (m: NetlistModel) => audit(m, DEFAULT_RULES).map((f) => f.ruleId);

describe('parseResistance', () => {
  it.each([
    ['4.7k', 4700],
    ['10k', 10000],
    ['1M', 1e6],
    ['0R', 0],
    ['4R7', 4.7],
    ['4k7', 4700],
    ['100', 100],
    ['100 ohm', 100],
    ['100n', 1e-7],
  ])('parses %s', (s, v) => {
    expect(parseResistance(s)).toBeCloseTo(v, 12);
  });
  it.each(['', 'abc', '4.7x', 'NC', '--'])('rejects %s', (s) => {
    expect(parseResistance(s)).toBeNull();
  });
  it('handles null/undefined', () => {
    expect(parseResistance(undefined)).toBeNull();
    expect(parseResistance(null)).toBeNull();
  });
});

describe('audit connectivity rules', () => {
  it('returns [] for an empty model', () => {
    expect(audit(model([], {}), DEFAULT_RULES)).toEqual([]);
  });

  it('flags a floating pin and a single-ended passive', () => {
    const m = model([comp('R1', '1k'), comp('U1', 'IC', 'SOP8')], {
      A: ['R1-1', 'U1-1'],
      LONE: ['R1-2'],
    });
    const f = audit(m, DEFAULT_RULES);
    const floating = f.find((x) => x.ruleId === 'floating-pin');
    expect(floating?.severity).toBe('warn');
    expect(floating?.designators).toEqual(['R1']);
    // The audit reads the SPICE text, which has no original pin numbers: the net is named instead.
    expect(floating?.nets).toEqual(['LONE']);
    expect(floating?.message).toContain('LONE');
    expect(floating?.message).not.toMatch(/pin\s*\d/i);
    const se = f.find((x) => x.ruleId === 'single-ended-passive');
    expect(se?.severity).toBe('warn');
    expect(se?.designators).toEqual(['R1']);
  });

  it('flags a component that is on no net', () => {
    const f = audit(model([comp('U9', 'IC', 'SOP8')], {}), DEFAULT_RULES);
    expect(f).toHaveLength(1);
    expect(f[0]?.ruleId).toBe('floating-pin');
  });

  it('does not flag a clean divider', () => {
    const m = model([comp('R1', '1k'), comp('R2', '1k')], {
      A: ['R1-1', 'R2-1'],
      B: ['R1-2', 'R2-2'],
    });
    expect(ids(m)).toEqual([]);
  });

  it('reports unparseable resistor value as info naming the component', () => {
    const m = model([comp('R1', 'abc'), comp('R2')], {
      A: ['R1-1', 'R2-1'],
      B: ['R1-2', 'R2-2'],
    });
    const f = audit(m, DEFAULT_RULES).filter((x) => x.ruleId === 'unparseable-value');
    expect(f.map((x) => x.designators[0])).toEqual(['R1', 'R2']);
    expect(f.every((x) => x.severity === 'info')).toBe(true);
  });

  it('reports same value with different footprints (info)', () => {
    const m = model(
      [comp('C1', '100nF', 'C0402'), comp('C2', '100nF', 'C0603'), comp('C3', '1uF', 'C0603')],
      { A: ['C1-1', 'C2-1', 'C3-1'], B: ['C1-2', 'C2-2', 'C3-2'] },
    );
    const f = audit(m, DEFAULT_RULES).filter((x) => x.ruleId === 'bom-mismatch');
    expect(f).toHaveLength(1);
    expect(f[0]?.designators).toEqual(['C1', 'C2']);
    expect(f[0]?.message).toContain('C0402');
    expect(f[0]?.message).toContain('C0603');
  });

  it('does not throw on null-ish model', () => {
    expect(audit(null as unknown as NetlistModel, DEFAULT_RULES)).toEqual([]);
  });
});

describe('audit on samples (report only)', () => {
  it('runs on versionA and versionB', () => {
    for (const f of ['versionA', 'versionB']) {
      const text = readFileSync(resolve(process.cwd(), 'samples', `${f}.net`), 'utf8');
      const r = parseProtel(text, `${f}.net`);
      expect(r.ok).toBe(true);
      if (!r.ok) continue;
      const findings = audit(r.value, DEFAULT_RULES);
      const counts: Record<string, number> = {};
      for (const x of findings) counts[x.ruleId] = (counts[x.ruleId] ?? 0) + 1;
      const lines = [`AUDIT_COUNTS ${f} total=${findings.length} ${JSON.stringify(counts)}`];
      for (const x of findings.slice(0, 40)) lines.push(`  ${x.severity} ${x.ruleId}: ${x.message}`);
      writeFileSync(join(tmpdir(), `audit_report_${f}.txt`), lines.join('\n'), 'utf8');
    }
  });
});
