import { describe, expect, it } from 'vitest';
import { audit } from '../../src/core/audit';
import { generateSpice } from '../../src/core/generateSpice';
import { isAutoNet, isGroundNet, isPowerNet, netBaseName, DEFAULT_RULES } from '../../src/core/rules';
import type { NetlistModel } from '../../src/core/types';

describe('KiCad net names', () => {
  it('unconnected-(...) is an auto net, like $1N and Net-(...)', () => {
    expect(isAutoNet('unconnected-(U1-IO3-Pad15)')).toBe(true);
    expect(isAutoNet('Net-(R1-Pad1)')).toBe(true);
    expect(isAutoNet('$1N12')).toBe(true);
    expect(isAutoNet('unconnected')).toBe(false);
    expect(isAutoNet('IO1')).toBe(false);
  });

  it('classifies sheet-path names by the part after the last slash', () => {
    expect(netBaseName('/VBUS')).toBe('VBUS');
    expect(netBaseName('/power/VBUS')).toBe('VBUS');
    expect(netBaseName('VBUS')).toBe('VBUS');
    expect(isPowerNet('/VBUS')).toBe(true);
    expect(isPowerNet('/power/VBAT')).toBe(false); // BAT is a pattern; VBAT is not
    expect(isPowerNet('/BAT')).toBe(true);
    expect(isPowerNet('/IO_5')).toBe(false);
    expect(isGroundNet('/GND')).toBe(true);
    expect(isGroundNet('/sub/AGND')).toBe(true);
    expect(isGroundNet('/GNDX')).toBe(false);
  });

  it('does not misread slashes inside auto-net names', () => {
    expect(isPowerNet('Net-(U1-A/B)')).toBe(false);
    expect(isGroundNet('Net-(U1-A/GND)')).toBe(false);
  });

  const comp = (designator: string, value: string) => ({ designator, partType: 'P', footprint: 'F', value, properties: {} });
  const model: NetlistModel = {
    sourceName: 'k.net',
    format: 'kicad',
    components: [comp('C1', '10u'), comp('U1', 'MCU'), comp('R1', '1k')],
    nets: [
      { name: '/VBUS', pins: [{ designator: 'C1', pinId: '1' }, { designator: 'U1', pinId: '1' }] },
      { name: '/GND', pins: [{ designator: 'C1', pinId: '2' }, { designator: 'U1', pinId: '2' }] },
      { name: 'unconnected-(U1-IO3-Pad15)', pins: [{ designator: 'U1', pinId: '3' }] },
      { name: 'unconnected-(U1-IO4-Pad16)', pins: [{ designator: 'U1', pinId: '4' }] },
      { name: 'unconnected-(R1-Pad2)', pins: [{ designator: 'R1', pinId: '2' }] },
    ],
  };

  it('writes unconnected-(...) pins as NC and slash-ground as node 0', () => {
    const spice = generateSpice(model);
    expect(spice).toContain('NC_U1_3');
    expect(spice).not.toContain('unconnected-');
    expect(spice.split('\n').find((l) => l.startsWith('C1'))).toBe('C1 /VBUS 0 10u F');
  });

  it('audit counts unconnected pins per component and sees /VBUS as a power net', () => {
    const f = audit(model, DEFAULT_RULES);
    const u1 = f.find((x) => x.key === 'unconnectedPins' && x.designators[0] === 'U1');
    expect(u1?.args?.count).toBe(2);
    expect(f.some((x) => x.message.includes('unconnected-('))).toBe(false);
    const decoupling = f.find((x) => x.ruleId === 'decoupling-count');
    expect(decoupling?.designators).toEqual(['C1']);
    expect(f.some((x) => x.ruleId === 'single-ended-passive' && x.designators[0] === 'R1')).toBe(true);
  });
});