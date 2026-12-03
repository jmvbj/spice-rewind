import { describe, it, expect } from 'vitest';
import { audit, nominalVoltage } from '../../src/core/audit';
import { DEFAULT_RULES } from '../../src/core/rules';
import type { Component, NetlistModel } from '../../src/core/types';

function comp(designator: string, value?: string): Component {
  const c: Component = { designator, partType: 'X', footprint: 'F', properties: {} };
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

const find = (m: NetlistModel, id: string, rules = DEFAULT_RULES) =>
  audit(m, rules).filter((f) => f.ruleId === id);

describe('missing I2C pull-up', () => {
  it('flags SDA net without pull-up (error)', () => {
    const m = model([comp('U1'), comp('U2')], { I2C_SDA: ['U1-1', 'U2-1'] });
    const f = find(m, 'missing-i2c-pullup');
    expect(f).toHaveLength(1);
    expect(f[0]?.severity).toBe('error');
    expect(f[0]?.nets).toEqual(['I2C_SDA']);
  });
  it('is silent when a 4.7k resistor goes to a power net', () => {
    const m = model([comp('U1'), comp('R1', '4.7k')], {
      i2c_scl: ['U1-1', 'R1-1'],
      '+3.3V': ['R1-2', 'U1-2'],
    });
    expect(find(m, 'missing-i2c-pullup')).toHaveLength(0);
  });
  it('flags when the resistor is outside the Rule_Table range', () => {
    const m = model([comp('U1'), comp('R1', '100k')], {
      SCL: ['U1-1', 'R1-1'],
      '+3.3V': ['R1-2', 'U1-2'],
    });
    expect(find(m, 'missing-i2c-pullup')).toHaveLength(1);
  });
  it('ignores nets without SDA/SCL in the name', () => {
    const m = model([comp('U1'), comp('U2')], { IO1: ['U1-1', 'U2-1'] });
    expect(find(m, 'missing-i2c-pullup')).toHaveLength(0);
  });
});

describe('decoupling count and minimum', () => {
  it('counts caps between power and ground (info), no warn', () => {
    const m = model([comp('C1', '100n'), comp('C2', '100n'), comp('U1')], {
      '+3.3V': ['C1-1', 'C2-1', 'U1-1'],
      GND: ['C1-2', 'C2-2', 'U1-2'],
    });
    const c = find(m, 'decoupling-count');
    expect(c).toHaveLength(1);
    expect(c[0]?.severity).toBe('info');
    expect(c[0]?.designators).toEqual(['C1', 'C2']);
    expect(find(m, 'decoupling-minimum')).toHaveLength(0);
  });
  it('warns when below minDecoupling', () => {
    const m = model([comp('U1'), comp('U2')], { '+5V': ['U1-1', 'U2-1'] });
    const w = find(m, 'decoupling-minimum');
    expect(w).toHaveLength(1);
    expect(w[0]?.severity).toBe('warn');
    expect(find(m, 'decoupling-count')[0]?.message).toContain('0 decoupling');
  });
  it('reads minDecoupling from the Rule_Table', () => {
    const m = model([comp('C1', '1u'), comp('U1')], {
      VCC: ['C1-1', 'U1-1'],
      GND: ['C1-2', 'U1-2'],
    });
    expect(find(m, 'decoupling-minimum')).toHaveLength(0);
    expect(find(m, 'decoupling-minimum', { ...DEFAULT_RULES, minDecoupling: 2 })).toHaveLength(1);
  });
});

describe('power-ground short', () => {
  it('flags a 0 ohm resistor between power and ground (error)', () => {
    const m = model([comp('R1', '0R')], { VCC: ['R1-1'], GND: ['R1-2'] });
    const f = find(m, 'power-ground-short');
    expect(f).toHaveLength(1);
    expect(f[0]?.severity).toBe('error');
    expect(f[0]?.designators).toEqual(['R1']);
  });
  it('flags a net that is both power and ground per the Rule_Table (direct)', () => {
    const m = model([comp('U1'), comp('U2')], { GND: ['U1-1', 'U2-1'] });
    const rules = { ...DEFAULT_RULES, powerNetPatterns: ['GND'] };
    expect(find(m, 'power-ground-short', rules)).toHaveLength(1);
  });
  it('is silent for a non-zero resistor', () => {
    const m = model([comp('R1', '10k')], { VCC: ['R1-1'], GND: ['R1-2'] });
    expect(find(m, 'power-ground-short')).toHaveLength(0);
  });
});

describe('resistor divider', () => {
  const comps = [comp('R1', '10k'), comp('R2', '10k'), comp('U1')];
  it('computes Vout from nominal voltage in the net name (info)', () => {
    const m = model(comps, {
      '+3.3V': ['R1-1'],
      MID: ['R1-2', 'R2-1', 'U1-1'],
      GND: ['R2-2'],
    });
    const f = find(m, 'resistor-divider');
    expect(f).toHaveLength(1);
    expect(f[0]?.severity).toBe('info');
    expect(f[0]?.message).toContain('1.65V');
  });
  it('skips when the middle net has another resistor', () => {
    const m = model([...comps, comp('R3', '1k')], {
      '+3.3V': ['R1-1'],
      MID: ['R1-2', 'R2-1', 'R3-1'],
      GND: ['R2-2', 'R3-2'],
    });
    expect(find(m, 'resistor-divider')).toHaveLength(0);
  });
  it('skips when no nominal voltage is in the net name', () => {
    const m = model(comps, { VCC: ['R1-1'], MID: ['R1-2', 'R2-1'], GND: ['R2-2'] });
    expect(find(m, 'resistor-divider')).toHaveLength(0);
  });
  it('parses nominal voltages', () => {
    expect(nominalVoltage('+3.3V')).toBe(3.3);
    expect(nominalVoltage('+5V')).toBe(5);
    expect(nominalVoltage('3V3')).toBe(3.3);
    expect(nominalVoltage('VBUS')).toBeNull();
  });
});
