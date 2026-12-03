import { describe, expect, it } from 'vitest';
import { generateSpice } from '../../src/core/generateSpice';
import type { NetlistModel } from '../../src/core/types';

const pin = (designator: string, pinId: string) => ({ designator, pinId });

function model(): NetlistModel {
  return {
    sourceName: 'a.net',
    format: 'protel',
    components: [
      { designator: 'R10', partType: 'Res', footprint: 'R0603', value: '10 k', properties: {} },
      { designator: 'R2', partType: 'Res', footprint: 'R0603', value: '4.7k', properties: {} },
      { designator: 'U1', partType: 'MCU', footprint: 'QFN 32', properties: {} },
    ],
    nets: [
      { name: 'GND', pins: [pin('R2', '2'), pin('U1', '2')] },
      { name: '$1N5', pins: [pin('R2', '1'), pin('R10', '1')] },
      { name: 'MY NET', pins: [pin('U1', '10'), pin('U1', '9'), pin('R10', '2')] },
      { name: '$1N9', pins: [pin('U1', '1')] },
    ],
  };
}

describe('generateSpice', () => {
  const out = generateSpice(model());
  const lines = out.trimEnd().split('\n');

  it('emits header comments with counts', () => {
    expect(lines.slice(0, 4)).toEqual([
      '* source: a.net',
      '* format: protel',
      '* components: 3',
      '* nets: 4',
    ]);
  });

  it('sorts components naturally and pins numerically, collapses ground', () => {
    const body = lines.slice(4);
    expect(body.map((l) => l.split(' ')[0])).toEqual(['R2', 'R10', 'U1']);
    expect(body[0]).toMatch(/^R2 AUTO_[0-9a-f]{8} 0 4\.7k R0603$/);
    expect(body[1]).toMatch(/^R10 AUTO_[0-9a-f]{8} MY_NET 10_k R0603$/);
    // U1: pin 1 single-pin auto net -> NC, pin 2 ground, 9 and 10 numeric order
    expect(body[2]).toBe('U1 NC_U1_1 0 MY_NET MY_NET MCU QFN_32'.replace('MCU', 'MCU'));
  });

  it('gives the same auto name to both ends of an auto net', () => {
    const body = lines.slice(4);
    expect(body[0]!.split(' ')[1]).toBe(body[1]!.split(' ')[1]);
  });

  it('is independent of input ordering', () => {
    const m = model();
    const shuffled: NetlistModel = {
      ...m,
      components: [...m.components].reverse(),
      nets: [...m.nets].reverse().map((n) => ({ ...n, pins: [...n.pins].reverse() })),
    };
    expect(generateSpice(shuffled)).toBe(out);
  });

  it('keeps every component-line field whitespace-free', () => {
    for (const l of lines.slice(4)) {
      expect(l.split(' ').every((f) => f !== '' && !/\s/.test(f))).toBe(true);
    }
  });

  it('handles empty and null-ish models without throwing', () => {
    const empty = generateSpice({ sourceName: 'e', format: 'kicad', components: [], nets: [] });
    expect(empty).toContain('* components: 0');
    expect(() => generateSpice(null as unknown as NetlistModel)).not.toThrow();
  });
});
