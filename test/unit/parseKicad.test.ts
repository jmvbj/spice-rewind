import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseKicad } from '../../src/core/parseKicad';

const sample = readFileSync(new URL('../fixtures/sample.kicad.net', import.meta.url), 'utf8');

function ok(input: string) {
  const r = parseKicad(input, 't.net');
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r;
}

describe('parseKicad', () => {
  it('parses every component and net of the sample', () => {
    const { value } = ok(sample);
    expect(value.format).toBe('kicad');
    expect(value.sourceName).toBe('t.net');
    expect(value.components.map((c) => c.designator)).toEqual(['R1', 'R2', 'C1', 'U1']);
    expect(value.nets.map((n) => n.name)).toEqual(['GND', '+3.3V', '/SDA', '/SCL', 'Net-(U1-PA0)']);
  });

  it('records reference, value, footprint and library identifier', () => {
    const r1 = ok(sample).value.components[0]!;
    expect(r1.value).toBe('4.7k');
    expect(r1.footprint).toBe('Resistor_SMD:R_0603_1608Metric');
    expect(r1.partType).toBe('Device:R');
    expect(r1.properties.lib).toBe('Device');
    expect(r1.properties.part).toBe('R');
  });

  it('handles unquoted atoms, escaped quotes and field properties', () => {
    const { components } = ok(sample).value;
    expect(components[2]!.value).toBe('100nF');
    expect(components[3]!.value).toBe('MCU "X1"');
    expect(components[3]!.properties.Manufacturer).toBe('ACME');
  });

  it('records node designator, pin id, pin function and type', () => {
    const sda = ok(sample).value.nets.find((n) => n.name === '/SDA')!;
    expect(sda.pins).toEqual([
      { designator: 'R1', pinId: '2', electricalType: 'Passive' },
      { designator: 'U1', pinId: '21', partPinName: 'PB7', electricalType: 'Bidirectional' },
    ]);
  });

  it('returns UNBALANCED_PARENS with the line of an unclosed paren', () => {
    const r = parseKicad('(export (version "E")\n  (components\n    (comp (ref "R1")\n', 'x');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('UNBALANCED_PARENS');
      expect(r.error.line).toBe(3); // innermost unclosed "(comp" starts on line 3
    }
  });

  it('returns UNBALANCED_PARENS with the line of an extra close paren', () => {
    const r = parseKicad('(export (components))\n\n)\n', 'x');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('UNBALANCED_PARENS');
      expect(r.error.line).toBe(3);
    }
  });

  it('returns errors instead of throwing for empty, null and non-export input', () => {
    expect(parseKicad('', 'x').ok).toBe(false);
    expect(parseKicad(null as unknown as string, 'x').ok).toBe(false);
    const r = parseKicad('(foo)', 'x');
    expect(!r.ok && r.error.code).toBe('PARSE');
  });

  it('warns on pins referencing unknown components', () => {
    const r = ok('(export (components) (nets (net (name "A") (node (ref "Q9") (pin "1")))))');
    expect(r.warnings.some((w) => w.code === 'DANGLING_PIN')).toBe(true);
  });
});
