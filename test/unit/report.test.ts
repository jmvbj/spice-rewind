import { describe, it, expect } from 'vitest';
import { buildReviewReport } from '../../src/core/report';
import { NO_EARLIER_VERSION_TEXT, NO_FINDINGS_TEXT } from '../../src/core/aiPack';
import type { AuditFinding } from '../../src/core/audit';
import type { DiffReport } from '../../src/core/diff';

const diff: DiffReport = {
  added: [],
  removed: [{ designator: 'R13', partType: 'R', footprint: '0603' }],
  rewired: [],
  changed: [],
  touchedNets: ['IO1'],
};
const f = (ruleId: string, severity: AuditFinding['severity']): AuditFinding => ({
  ruleId, severity, message: `m-${ruleId}`, designators: ['U1'], nets: ['N1'],
});

describe('buildReviewReport', () => {
  it('contains title, timestamp, versions, mode, diff, grouped findings and fenced SPICE in order', () => {
    const out = buildReviewReport({
      timestamp: '2026-01-02T03:04:05Z',
      oldLabel: '#1 a.net',
      newLabel: '#2 b.net',
      diffMode: 'topology',
      diff,
      findings: [f('r-info', 'info'), f('r-err', 'error'), f('r-warn', 'warn')],
      spice: '* SPICE\nR1 A B 1k',
    });
    expect(out.startsWith('# SPICE Rewind Review Report')).toBe(true);
    const idx = ['2026-01-02T03:04:05Z', '#1 a.net → #2 b.net', 'topology', '- R13', '### ERROR (1)', '### WARN (1)', '### INFO (1)', '```text\n* SPICE'].map(
      (s) => out.indexOf(s),
    );
    expect(idx.every((n) => n >= 0)).toBe(true);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
  });

  it('is deterministic and handles empty input', () => {
    const a = buildReviewReport({ timestamp: 't', newLabel: '#1 x', spice: 's' });
    expect(buildReviewReport({ timestamp: 't', newLabel: '#1 x', spice: 's' })).toBe(a);
    expect(a).toContain(NO_EARLIER_VERSION_TEXT);
    expect(a).toContain(NO_FINDINGS_TEXT);
    expect(a).toContain('no earlier version');
    expect(() => buildReviewReport(null)).not.toThrow();
  });

  it('uses a longer fence when SPICE contains backticks', () => {
    const out = buildReviewReport({ spice: 'a ``` b' });
    expect(out).toContain('````text\na ``` b\n````');
  });
});
