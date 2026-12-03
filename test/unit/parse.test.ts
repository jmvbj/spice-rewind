import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseNetlist } from '../../src/core/parse';

const kicad = readFileSync(new URL('../fixtures/sample.kicad.net', import.meta.url), 'utf8');

const protel = [
  'PROTEL NETLIST 2.0',
  '[',
  'DESIGNATOR',
  'R1',
  'FOOTPRINT',
  'R0603',
  'PARTTYPE',
  'Res_0603',
  'DESCRIPTION',
  '',
  'Value',
  '10k',
  '',
  '*',
  ']',
  '(',
  'IO1 ',
  'R1-1 Res_0603-1 Passive ',
  ')',
  '',
].join('\r\n');

describe('parseNetlist', () => {
  it('dispatches Protel text to the Protel parser', () => {
    const r = parseNetlist(protel, 'a.net');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.format).toBe('protel');
      expect(r.value.sourceName).toBe('a.net');
      expect(r.value.components[0]?.designator).toBe('R1');
    }
  });

  it('dispatches KiCad text to the KiCad parser', () => {
    const r = parseNetlist(kicad, 'k.net');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.format).toBe('kicad');
      expect(r.value.components.length).toBeGreaterThan(0);
    }
  });

  it('returns EMPTY for an empty string', () => {
    const r = parseNetlist('', 'e.net');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('EMPTY');
  });

  it('returns UNKNOWN_FORMAT for unrecognised text', () => {
    const r = parseNetlist('hello world', 'u.net');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('UNKNOWN_FORMAT');
  });

  it('returns an error value for null and undefined without throwing', () => {
    for (const input of [null, undefined]) {
      const r = parseNetlist(input, 'n.net');
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('EMPTY');
    }
  });
});
