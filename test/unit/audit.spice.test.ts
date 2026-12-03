import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { audit } from '../../src/core/audit';
import { generateSpice } from '../../src/core/generateSpice';
import { parseNetlist } from '../../src/core/index';
import { parseSpice } from '../../src/core/parseSpice';
import { DEFAULT_RULES } from '../../src/core/rules';
import type { NetlistModel, Pin } from '../../src/core/types';

// The audit reads only what the canonical SPICE text contains. These tests pin that guarantee down.

function sample(name: string): NetlistModel {
  const r = parseNetlist(readFileSync(join(__dirname, '..', '..', 'samples', name), 'utf8'), name);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

function viaSpice(model: NetlistModel): NetlistModel {
  const r = parseSpice(generateSpice(model));
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

const comp = (designator: string, value?: string) => ({
  designator,
  partType: 'Part',
  footprint: 'FP',
  ...(value !== undefined ? { value } : {}),
  properties: {},
});
const pin = (designator: string, pinId: string, partPinName?: string): Pin =>
  partPinName === undefined ? { designator, pinId } : { designator, pinId, partPinName };

function board(withPinNames: boolean): NetlistModel {
  const n = (d: string, id: string, name: string) => (withPinNames ? pin(d, id, name) : pin(d, id));
  return {
    sourceName: 'board.net',
    format: 'protel',
    components: [comp('R1', '10k'), comp('R2', '10 k'), comp('C1', '100n'), comp('U1', 'MCU'), comp('U2', 'IC')],
    nets: [
      { name: '+3.3V', pins: [pin('R1', '1'), pin('C1', '1'), n('U1', '7', 'VDD')] },
      { name: 'AGND', pins: [pin('R2', '2'), pin('C1', '2'), n('U1', '8', 'GND')] },
      { name: '$1N3', pins: [pin('R1', '2'), pin('R2', '1'), n('U1', '3', 'SDA')] },
      { name: '$1N9', pins: [n('U1', '5', 'SCL')] },
      { name: 'LONE', pins: [pin('U2', '4')] },
    ],
  };
}

describe('audit works on the SPICE text only', () => {
  it.each(['versionA.net', 'versionB.net', 'versionC.net'])('%s: netlist and SPICE text give identical findings', (file) => {
    const model = sample(file);
    expect(audit(viaSpice(model), DEFAULT_RULES)).toEqual(audit(model, DEFAULT_RULES));
  });

  it('a hand-made board with auto nets, NC pins, ground aliases and spaced values is identical both ways', () => {
    const model = board(false);
    const direct = audit(model, DEFAULT_RULES);
    expect(audit(viaSpice(model), DEFAULT_RULES)).toEqual(direct);
    // Sanity: the board really exercises the interesting cases.
    const keys = direct.map((f) => f.key);
    expect(keys).toContain('unconnectedPins');
    expect(keys).toContain('floatingNet');
    expect(keys).toContain('divider');
  });

  it('pin names in the netlist (SDA, SCL, ...) never change the findings', () => {
    expect(audit(board(true), DEFAULT_RULES)).toEqual(audit(board(false), DEFAULT_RULES));
  });

  it('ground aliases show up as GND and auto nets by their SPICE name', () => {
    const f = audit(board(false), DEFAULT_RULES).find((x) => x.key === 'divider');
    expect(f).toBeDefined();
    expect(f?.nets).toContain('GND');
    expect(f?.nets.some((n) => /^AUTO_[0-9a-f]{8}$/.test(n))).toBe(true);
    expect(f?.nets).not.toContain('AGND');
    expect(f?.nets).not.toContain('$1N3');
  });

  it('the changed-nets filter still matches nets by their original names', () => {
    const model = board(false);
    const kept = audit(model, DEFAULT_RULES, new Set(['$1N3']));
    expect(kept.map((x) => x.key)).toEqual(['divider']);
    expect(audit(model, DEFAULT_RULES, new Set(['AGND'])).some((x) => x.key === 'divider')).toBe(true);
    expect(audit(model, DEFAULT_RULES, new Set(['NOT_A_NET']))).toEqual([]);
  });

  it('messages never contain original pin numbers (SPICE does not keep them)', () => {
    for (const f of audit(board(false), DEFAULT_RULES)) expect(f.message).not.toMatch(/\bpin\s*\d/i);
  });

  it('there is no I2C rule: nets named SDA/SCL without a pull-up raise nothing', () => {
    const m: NetlistModel = {
      sourceName: 'i2c.net',
      format: 'protel',
      components: [comp('U1', 'MCU'), comp('U2', 'SENSOR')],
      nets: [
        { name: 'SDA', pins: [pin('U1', '1', 'SDA'), pin('U2', '1', 'SDA')] },
        { name: 'SCL', pins: [pin('U1', '2', 'SCL'), pin('U2', '2', 'SCL')] },
      ],
    };
    expect(audit(m, DEFAULT_RULES)).toEqual([]);
  });
});