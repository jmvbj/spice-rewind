import { describe, expect, it } from 'vitest';
import { diffModels, formatDiffReport, isDiffEmpty } from '../../src/core/diff';
import type { Component, NetlistModel, Pin } from '../../src/core/types';

function comp(designator: string, partType: string, footprint: string, value?: string): Component {
  const c: Component = { designator, partType, footprint, properties: {} };
  if (value !== undefined) c.value = value;
  return c;
}
const pin = (designator: string, pinId: string): Pin => ({ designator, pinId });

function model(
  components: Component[],
  nets: Array<[string, Array<[string, string]>]>,
): NetlistModel {
  return {
    sourceName: 't',
    format: 'protel',
    components,
    nets: nets.map(([name, pins]) => ({ name, pins: pins.map(([d, p]) => pin(d, p)) })),
  };
}

const A = model(
  [comp('U2', 'MCU', 'QFN', undefined), comp('U4', 'IC', 'SOT', undefined), comp('R13', 'Res_0603', 'R0603', '4.7k')],
  [
    ['IO1', [['U2', '3'], ['U4', '1'], ['R13', '1']]],
    ['$1N5', [['R13', '2'], ['U4', '2']]],
    ['GND', [['U2', '1']]],
  ],
);
const B = model(
  [comp('U2', 'MCU', 'QFN', undefined), comp('U4', 'IC', 'SOT', undefined)],
  [
    ['IO1', [['U2', '3'], ['U4', '1']]],
    ['$1N9', [['U4', '2']]],
    ['GND', [['U2', '1']]],
  ],
);

describe('diffModels designator mode', () => {
  it('reports removed component and touched nets (IO1 loses R13-1)', () => {
    const r = diffModels(A, B, 'designator');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.removed.map((c) => c.designator)).toEqual(['R13']);
    expect(r.value.added).toEqual([]);
    expect(r.value.rewired).toEqual([]);
    expect(r.value.touchedNets).toEqual(['$1N5', 'IO1']);
  });

  it('is symmetric on swap', () => {
    const r = diffModels(B, A, 'designator');
    expect(r.ok && r.value.added.map((c) => c.designator)).toEqual(['R13']);
  });

  it('reports rewired pin and changed value/footprint', () => {
    const b2 = model(
      [comp('U2', 'MCU', 'QFN'), comp('U4', 'IC', 'SOT'), comp('R13', 'Res_0603', 'R0805', '10k')],
      [
        ['IO1', [['U2', '3'], ['U4', '1']]],
        ['NET', [['R13', '1']]],
        ['$1N5', [['R13', '2'], ['U4', '2']]],
        ['GND', [['U2', '1']]],
      ],
    );
    const r = diffModels(A, b2, 'designator');
    if (!r.ok) throw new Error('unexpected');
    expect(r.value.rewired.map((w) => w.text)).toEqual(['R13 pin 1: IO1 -> NET']);
    expect(r.value.changed).toEqual([
      { designator: 'R13', field: 'footprint', from: 'R0603', to: 'R0805' },
      { designator: 'R13', field: 'value', from: '4.7k', to: '10k' },
    ]);
    const text = formatDiffReport(r.value);
    expect(text).toContain('~ R13 pin 1: IO1 -> NET');
    expect(text).toContain('~ R13 value: 4.7k -> 10k');
  });

  it('self diff is empty in both modes; empty models are fine', () => {
    for (const mode of ['designator', 'topology'] as const) {
      const r = diffModels(A, A, mode);
      expect(r.ok && isDiffEmpty(r.value)).toBe(true);
    }
    const e = model([], []);
    const r = diffModels(e, e, 'topology');
    expect(r.ok && formatDiffReport(r.value)).toBe('No differences.');
  });

  it('returns an error result for null input', () => {
    expect(diffModels(null, A).ok).toBe(false);
  });
});

describe('diffModels topology mode', () => {
  it('ignores consistent re-annotation and auto-net renaming', () => {
    const renamed = model(
      [comp('U7', 'MCU', 'QFN'), comp('U8', 'IC', 'SOT'), comp('R99', 'Res_0603', 'R0603', '4.7k')],
      [
        ['IO1', [['U7', '3'], ['U8', '1'], ['R99', '1']]],
        ['$1N777', [['R99', '2'], ['U8', '2']]],
        ['GND', [['U7', '1']]],
      ],
    );
    const r = diffModels(A, renamed, 'topology');
    expect(r.ok && isDiffEmpty(r.value)).toBe(true);
    const d = diffModels(A, renamed, 'designator');
    expect(d.ok && isDiffEmpty(d.value)).toBe(false);
  });

  it('reports added/removed by signature and output is deterministic', () => {
    const r = diffModels(A, B, 'topology');
    if (!r.ok) throw new Error('unexpected');
    expect(r.value.removed.map((c) => c.designator)).toEqual(['R13']);
    const shuffled: NetlistModel = {
      ...A,
      components: [...A.components].reverse(),
      nets: [...A.nets].reverse().map((n) => ({ ...n, pins: [...n.pins].reverse() })),
    };
    const r2 = diffModels(shuffled, B, 'topology');
    expect(r2).toEqual(r);
  });
});
