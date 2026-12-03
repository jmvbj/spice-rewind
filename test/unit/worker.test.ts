import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseNetlist } from '../../src/core/index';
import { handleJob } from '../../src/node/worker';

const a = readFileSync('samples/versionA.net', 'utf8');
const b = readFileSync('samples/versionB.net', 'utf8');

describe('worker handleJob', () => {
  it('processes a revision pair into spice, diff, findings and ai pack', () => {
    const r = handleJob({
      id: 7, kind: 'process', oldText: a, newText: b, sourceName: 'versionB.net',
      diffMode: 'designator', changedNetsOnly: false, buildAiPack: true,
    });
    expect(r.id).toBe(7);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.spice.length).toBeGreaterThan(0);
    expect(r.value.diff).not.toBeNull();
    expect(Array.isArray(r.value.findings)).toBe(true);
    expect(r.value.aiPack).toContain(r.value.spice.split('\n')[0]);
    expect(() => structuredClone(r)).not.toThrow();
  });

  it('works without an old revision and filters by changed nets', () => {
    const r = handleJob({ id: 1, kind: 'process', newText: b, sourceName: 'versionB.net' });
    expect(r.ok && r.value.diff).toBe(null);
    const all = handleJob({ id: 2, kind: 'process', oldText: a, newText: b, sourceName: 'b.net' });
    const some = handleJob({ id: 3, kind: 'process', oldText: a, newText: b, sourceName: 'b.net', changedNetsOnly: true });
    if (all.ok && some.ok) expect(some.value.findings.length).toBeLessThanOrEqual(all.value.findings.length);
  });

  it('accepts pre-parsed snapshot models and matches the text path', () => {
    const ma = parseNetlist(a, 'versionA.net');
    const mb = parseNetlist(b, 'versionB.net');
    if (!ma.ok || !mb.ok) throw new Error('sample parse failed');
    const fromText = handleJob({ id: 8, kind: 'process', oldText: a, newText: b, sourceName: 'versionB.net' });
    const fromModel = handleJob({ id: 9, kind: 'process', oldModel: ma.value, newModel: mb.value, sourceName: 'versionB.net' });
    expect(fromModel.ok && fromText.ok).toBe(true);
    if (!fromModel.ok || !fromText.ok) return;
    expect(fromModel.value.spice).toBe(fromText.value.spice);
    expect(fromModel.value.diff).toEqual(fromText.value.diff);
    expect(fromModel.value.findings).toEqual(fromText.value.findings);
  });

  it('returns an error reply for empty input and bad jobs without throwing', () => {
    const e = handleJob({ id: 4, kind: 'process', newText: '', sourceName: 'x.net' });
    expect(e.ok).toBe(false);
    const bad = handleJob({ id: 5, kind: 'nope' } as never);
    expect(bad.ok).toBe(false);
    expect(handleJob(null as never).ok).toBe(false);
  });
});

describe('worker handleJob diff counts', () => {
  it('returns both diff counts regardless of the active mode, serializable', () => {
    const c = readFileSync('samples/versionC.net', 'utf8');
    for (const diffMode of ['designator', 'topology'] as const) {
      const r = handleJob({ id: 1, kind: 'process', oldText: b, newText: c, sourceName: 'c.net', diffMode });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.diffCounts?.topology).toBe(0);
      expect(r.value.diffCounts?.designator).toBeGreaterThan(0);
      expect(() => structuredClone(r)).not.toThrow();
    }
    const none = handleJob({ id: 2, kind: 'process', newText: b, sourceName: 'b.net' });
    expect(none.ok && none.value.diffCounts).toBe(null);
  });

  it('includes the ASCII view in the AI pack when a selection is given', () => {
    const r = handleJob({ id: 3, kind: 'process', oldText: a, newText: b, sourceName: 'b.net', buildAiPack: true, asciiSelection: { kind: 'net', id: 'IO1' } });
    expect(r.ok && r.value.aiPack).toContain('[NET IO1]');
  });
});
