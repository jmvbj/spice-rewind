import { describe, it, expect } from 'vitest';
import { buildAiPack, NO_EARLIER_VERSION_TEXT, NO_ASCII_VIEW_TEXT, NO_FINDINGS_TEXT } from '../../src/core/aiPack';
import type { AiPackFinding } from '../../src/core/aiPack';
import type { DiffReport } from '../../src/core/diff';

const diff: DiffReport = {
  added: [],
  removed: [{ designator: 'R13', partType: 'R', footprint: '0603' }],
  rewired: [],
  changed: [],
  touchedNets: ['IO1'],
};
const findings: AiPackFinding[] = [
  { ruleId: 'floating-pin', severity: 'warn', message: 'Pin floats', designators: ['U1'], nets: ['N1'] },
];

describe('buildAiPack', () => {
  it('orders rules, diff, findings, spice, ascii view', () => {
    const out = buildAiPack({
      rulesText: 'RULES-X', diff, findings, spice: 'SPICE-X', asciiView: 'ASCII-X',
    });
    const idx = ['RULES-X', '- R13', 'floating-pin', 'SPICE-X', 'ASCII-X'].map((s) => out.indexOf(s));
    expect(idx.every((n) => n >= 0)).toBe(true);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
    expect(out).not.toContain(NO_EARLIER_VERSION_TEXT);
  });

  it('states no earlier version when diff is absent', () => {
    const out = buildAiPack({ rulesText: 'r', findings: [], spice: 's' });
    expect(out).toContain(NO_EARLIER_VERSION_TEXT);
    expect(out).toContain(NO_FINDINGS_TEXT);
    expect(out).toContain(NO_ASCII_VIEW_TEXT);
  });

  it('is deterministic and never throws on bad input', () => {
    const input = { rulesText: 'r', diff, findings, spice: 's', asciiView: '' };
    expect(buildAiPack(input)).toBe(buildAiPack(input));
    expect(() => buildAiPack(null)).not.toThrow();
    expect(() => buildAiPack(undefined)).not.toThrow();
    expect(() => buildAiPack({ findings: [null as unknown as AiPackFinding] })).not.toThrow();
    expect(buildAiPack({})).toContain('CANONICAL SPICE');
  });
});
