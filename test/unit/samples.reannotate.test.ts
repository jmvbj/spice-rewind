import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseProtel } from '../../src/core/parseProtel';
import { diffModels, isDiffEmpty } from '../../src/core/diff';
import type { NetlistModel } from '../../src/core/types';

function load(dir: string, name: string): NetlistModel {
  const text = readFileSync(join(__dirname, '../../', dir, name), 'utf-8');
  const r = parseProtel(text, name);
  if (!r.ok) throw new Error(`parse failed: ${r.error.message}`);
  return r.value;
}

// Requirements 6.2, 6.10 (Property 7): a pure re-annotation is invisible in topology mode.
describe('sample diff: version B -> version C (re-annotation only)', () => {
  const b = load('samples', 'versionB.net');
  const c = load('samples', 'versionC.net');

  it('has the same component and net counts as B', () => {
    expect(c.components.length).toBe(b.components.length);
    expect(c.nets.length).toBe(b.nets.length);
  });

  it('designator mode reports noise', () => {
    const r = diffModels(b, c, 'designator');
    if (!r.ok) throw new Error(r.error.message);
    expect(isDiffEmpty(r.value)).toBe(false);
    expect(r.value.removed.map((x) => x.designator)).toContain('R1');
    expect(r.value.added.map((x) => x.designator)).toContain('R101');
  });

  it('topology mode reports no changes', () => {
    const r = diffModels(b, c, 'topology');
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value).toEqual({ added: [], removed: [], rewired: [], changed: [], touchedNets: [] });
  });

  it('web sample copy is byte-identical to samples/', () => {
    const a = readFileSync(join(__dirname, '../../samples/versionC.net'));
    const w = readFileSync(join(__dirname, '../../src/web/samples/versionC.net'));
    expect(w.equals(a)).toBe(true);
  });
});

// Generator sanity: every renamed component keeps value/footprint/partType and its connected net names.
describe('versionC generator consistency', () => {
  const b = load('samples', 'versionB.net');
  const c = load('samples', 'versionC.net');
  const RENAMES: Array<[string, string]> = [
    ['R1', 'R101'], ['R2', 'R102'], ['R3', 'R103'], ['R5', 'R105'], ['R6', 'R106'], ['R7', 'R107'],
    ['C1', 'C101'], ['C2', 'C102'], ['C3', 'C103'], ['C4', 'C104'], ['C5', 'C105'], ['C6', 'C106'],
  ];
  const netsOf = (m: NetlistModel, d: string): string[] =>
    m.nets
      .flatMap((n) => n.pins.filter((p) => p.designator === d).map((p) => `${p.pinId}@${n.name}`))
      .sort();
  it.each(RENAMES)('%s -> %s keeps attributes and pin/net connections', (from, to) => {
    const o = b.components.find((x) => x.designator === from);
    const n = c.components.find((x) => x.designator === to);
    expect(o).toBeDefined();
    expect(n).toBeDefined();
    expect([n?.partType, n?.footprint, n?.value]).toEqual([o?.partType, o?.footprint, o?.value]);
    expect(netsOf(c, to)).toEqual(netsOf(b, from));
    expect(netsOf(c, to).length).toBeGreaterThan(0);
    expect(c.components.some((x) => x.designator === from)).toBe(false);
  });
});
