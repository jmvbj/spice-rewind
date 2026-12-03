import { describe, it, expect } from 'vitest';
import { audit, compareFindings, formatAuditFindings } from '../../src/core/audit';
import type { AuditFinding } from '../../src/core/audit';
import { DEFAULT_RULES } from '../../src/core/rules';
import type { NetlistModel, Pin } from '../../src/core/types';

function f(p: Partial<AuditFinding>): AuditFinding {
  return { ruleId: 'x', severity: 'info', message: 'm', designators: [], nets: [], ...p };
}

function model(
  comps: { d: string; value?: string }[],
  nets: { name: string; pins: Pin[] }[],
): NetlistModel {
  return {
    sourceName: 't',
    format: 'protel',
    components: comps.map((c) => ({
      designator: c.d,
      partType: 'X',
      footprint: 'F',
      ...(c.value !== undefined ? { value: c.value } : {}),
      properties: {},
    })),
    nets,
  };
}

const pin = (designator: string, pinId: string, partPinName?: string): Pin =>
  partPinName === undefined ? { designator, pinId } : { designator, pinId, partPinName };

describe('finalize: sorting', () => {
  it('sorts by severity, rule id, then tie-breaks', () => {
    const list = [
      f({ severity: 'info', ruleId: 'a' }),
      f({ severity: 'warn', ruleId: 'z' }),
      f({ severity: 'error', ruleId: 'b', message: 'two' }),
      f({ severity: 'error', ruleId: 'b', message: 'one' }),
      f({ severity: 'error', ruleId: 'a', designators: ['R10'] }),
      f({ severity: 'error', ruleId: 'a', designators: ['R2'] }),
    ];
    const sorted = [...list].sort(compareFindings);
    expect(sorted.map((x) => `${x.severity}/${x.ruleId}/${x.designators.join()}/${x.message}`)).toEqual([
      'error/a/R2/m',
      'error/a/R10/m',
      'error/b//one',
      'error/b//two',
      'warn/z//m',
      'info/a//m',
    ]);
  });

  it('audit output is sorted with errors first', () => {
    // A 0 ohm resistor from power to ground gives the error; the lone U1 pin a warning; the rails infos.
    const m = model(
      [{ d: 'R1', value: '0' }, { d: 'C1', value: '1u' }, { d: 'U1' }],
      [
        { name: 'LONE', pins: [pin('U1', '1')] },
        { name: '+3.3V', pins: [pin('C1', '1'), pin('R1', '1')] },
        { name: 'GND', pins: [pin('C1', '2'), pin('R1', '2')] },
      ],
    );
    const out = audit(m, DEFAULT_RULES);
    const order = ['error', 'warn', 'info'];
    const idx = out.map((x) => order.indexOf(x.severity));
    expect(idx).toEqual([...idx].sort((a, b) => a - b));
    expect(out[0]?.severity).toBe('error');
  });
});

describe('finalize: changedNets filter', () => {
  // U1 is a real component, so both lone pins survive in the SPICE view the audit reads.
  const m = model(
    [{ d: 'R1', value: '4.7k' }, { d: 'U1' }],
    [
      { name: 'SDA', pins: [pin('U1', '1')] },
      { name: 'SCL', pins: [pin('U1', '2')] },
    ],
  );

  it('keeps only findings touching a changed net', () => {
    const all = audit(m, DEFAULT_RULES);
    const some = audit(m, DEFAULT_RULES, new Set(['SDA']));
    expect(some.length).toBeGreaterThan(0);
    expect(some.length).toBeLessThan(all.length);
    for (const x of some) expect(x.nets).toContain('SDA');
    for (const x of some) expect(all).toContainEqual(x);
  });

  it('empty set yields nothing; no set yields everything', () => {
    expect(audit(m, DEFAULT_RULES, new Set())).toEqual([]);
    expect(audit(m, DEFAULT_RULES).length).toBeGreaterThan(0);
  });
});

describe('formatAuditFindings', () => {
  it('formats and handles empty input', () => {
    expect(formatAuditFindings([])).toBe('No audit findings.');
    expect(formatAuditFindings(null)).toBe('No audit findings.');
    expect(formatAuditFindings([f({ severity: 'error', ruleId: 'r', message: 'boom', designators: ['U1'], nets: ['N'] })])).toBe(
      '[error] r: boom (components: U1; nets: N)',
    );
  });
});
