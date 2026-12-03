import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseProtel } from '../../src/core/parseProtel';

const comp = (des: string, fp: string, pt: string, props: string[] = []): string =>
  ['[', 'DESIGNATOR', des, 'FOOTPRINT', fp, 'PARTTYPE', pt, 'DESCRIPTION', '', ...props, '', '*', ']'].join('\r\n');

const net = (name: string, pins: string[]): string => ['(', `${name} `, ...pins, ')'].join('\r\n');

const doc = (...blocks: string[]): string => ['PROTEL NETLIST 2.0', ...blocks, ''].join('\r\n');

describe('parseProtel', () => {
  it('parses components and nets, value from Value then Name, non-ASCII, alnum pins', () => {
    const text =
      '\uFEFF' +
      doc(
        comp('R13', 'R0603', 'Res_0603', ['Name', '10k', 'Value', '4.7k', 'LCSC Part Name', '微控制器', 'Reuse Block', '', 'Group ID', '']),
        comp('C20', 'C0603', 'CAP_0603', ['Name', '0.1UF']),
        comp('USBC1', 'USB', 'TYPE-C', []),
        net('IO1', ['R13-1 Res_0603-1 Input   ', 'USBC1-A7 TYPE-C-31-M-12-DN1 Passive ']),
      );
    const r = parseProtel(text, 'a.net');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const [r13, c20, usb] = r.value.components;
    expect(r13?.value).toBe('4.7k');
    expect(r13?.properties['LCSC Part Name']).toBe('微控制器');
    expect(r13?.properties['Group ID']).toBe('');
    expect(r13?.footprint).toBe('R0603');
    expect(r13?.partType).toBe('Res_0603');
    expect(c20?.value).toBe('0.1UF');
    expect(usb?.value).toBeUndefined();
    const pins = r.value.nets[0]?.pins ?? [];
    expect(r.value.nets[0]?.name).toBe('IO1');
    expect(pins[0]).toEqual({ designator: 'R13', pinId: '1', partPinName: 'Res_0603-1', electricalType: 'Input' });
    expect(pins[1]).toMatchObject({ designator: 'USBC1', pinId: 'A7', partPinName: 'TYPE-C-31-M-12-DN1' });
    expect(r.warnings).toEqual([]);
  });

  it('accepts LF endings and blank DESCRIPTION', () => {
    const text = doc(comp('R1', 'R0603', 'Res', ['Value', '1k']), net('N', ['R1-2 x Passive'])).replace(/\r\n/g, '\n');
    const r = parseProtel(text, 'x');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.components[0]?.value).toBe('1k');
  });

  it('returns UNCLOSED_BLOCK for component and net with start line', () => {
    const c = parseProtel(['PROTEL NETLIST 2.0', '[', 'DESIGNATOR', 'R1', 'FOOTPRINT', 'F', 'PARTTYPE', 'P', 'DESCRIPTION', '', 'Value', '1k'].join('\n'), 'x');
    expect(c.ok).toBe(false);
    if (!c.ok) {
      expect(c.error.code).toBe('UNCLOSED_BLOCK');
      expect(c.error.line).toBe(2);
      expect(c.error.message).toContain('component');
    }
    const n = parseProtel(['PROTEL NETLIST 2.0', '', '(', 'NET', 'R1-1 a Passive'].join('\n'), 'x');
    expect(n.ok).toBe(false);
    if (!n.ok) {
      expect(n.error.code).toBe('UNCLOSED_BLOCK');
      expect(n.error.line).toBe(3);
      expect(n.error.message).toContain('net');
    }
  });

  it('warns for pins whose designator has no component block and keeps parsing', () => {
    const r = parseProtel(doc(comp('R1', 'F', 'P'), net('N1', ['R1-1 a Passive', 'U9-3 b Passive'])), 'x');
    expect(r.ok).toBe(true);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]?.message).toContain('N1');
    expect(r.warnings[0]?.message).toContain('U9');
  });

  it('returns EMPTY for empty/null input without throwing', () => {
    for (const v of ['', '   ', null as unknown as string, undefined as unknown as string]) {
      const r = parseProtel(v, 'x');
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('EMPTY');
    }
  });

  it('parses both workspace samples without error', () => {
    const counts: Record<string, string> = {};
    for (const f of ['versionA', 'versionB']) {
      const text = readFileSync(resolve(process.cwd(), 'samples', `${f}.net`), 'utf8');
      const r = parseProtel(text, `${f}.net`);
      expect(r.ok).toBe(true);
      if (r.ok) counts[f] = `${r.value.components.length} components / ${r.value.nets.length} nets / ${r.warnings.length} warnings`;
    }
    console.log('SAMPLE COUNTS', JSON.stringify(counts));
  });
});
