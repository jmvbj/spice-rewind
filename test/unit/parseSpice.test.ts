import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { generateSpice } from '../../src/core/generateSpice';
import { parseProtel } from '../../src/core/parseProtel';
import { parseSpice } from '../../src/core/parseSpice';
import type { NetlistModel } from '../../src/core/types';

const model: NetlistModel = {
  sourceName: 'hand.net',
  format: 'protel',
  components: [
    { designator: 'R10', partType: 'Res_0603', footprint: 'R0603', value: '4.7k', properties: {} },
    { designator: 'R2', partType: 'Res_0603', footprint: 'R0603', value: '10k', properties: {} },
    { designator: 'U1', partType: 'MCU', footprint: 'QFN 8', properties: {} },
  ],
  nets: [
    { name: 'GND', pins: [{ designator: 'R2', pinId: '2' }, { designator: 'U1', pinId: '1' }] },
    { name: '+3.3V', pins: [{ designator: 'R2', pinId: '1' }, { designator: 'R10', pinId: '1' }] },
    { name: '$1N5', pins: [{ designator: 'R10', pinId: '2' }, { designator: 'U1', pinId: '2' }] },
    { name: 'IO 1', pins: [{ designator: 'U1', pinId: '3' }] },
  ],
};

describe('parseSpice', () => {
  it('reads components, ground and nets from canonical text', () => {
    const r = parseSpice(generateSpice(model));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.components.map((c) => c.designator)).toEqual(['R2', 'R10', 'U1']);
    expect(r.value.sourceName).toBe('hand.net');
    expect(r.value.nets.some((n) => n.name === 'GND' && n.pins.length === 2)).toBe(true);
  });

  it('is idempotent on a hand-built model', () => {
    const a = generateSpice(model);
    const r = parseSpice(a);
    expect(r.ok).toBe(true);
    if (r.ok) expect(generateSpice(r.value)).toBe(a);
  });

  it('is idempotent on samples/versionA.net', () => {
    const text = readFileSync(resolve(process.cwd(), 'samples', 'versionA.net'), 'utf8');
    const p = parseProtel(text, 'versionA.net');
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    const a = generateSpice(p.value);
    const r = parseSpice(a);
    expect(r.ok).toBe(true);
    if (r.ok) expect(generateSpice(r.value)).toBe(a);
  });

  it('returns errors instead of throwing', () => {
    for (const bad of [null, undefined, '', '   \n', 'R1 a b c d']) {
      const r = parseSpice(bad as string);
      expect(r.ok).toBe(false);
    }
  });
});
