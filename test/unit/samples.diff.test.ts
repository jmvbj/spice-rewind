import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseProtel } from '../../src/core/parseProtel';
import { diffModels, formatDiffReport } from '../../src/core/diff';
import type { NetlistModel } from '../../src/core/types';

function load(name: string): NetlistModel {
  const text = readFileSync(join(__dirname, '../../samples', name), 'utf-8');
  const r = parseProtel(text, name);
  if (!r.ok) throw new Error(`parse failed: ${r.error.message}`);
  return r.value;
}

function pinsOf(m: NetlistModel, net: string): string[] {
  const n = m.nets.find((x) => x.name === net);
  return (n?.pins ?? []).map((p) => `${p.designator}-${p.pinId}`).sort();
}

describe('sample diff: version A -> version B (Requirements 6.12, 17.6)', () => {
  const a = load('versionA.net');
  const b = load('versionB.net');

  it('IO1 loses R13-1, leaving U2-3 and U4-1', () => {
    expect(pinsOf(a, 'IO1')).toEqual(['R13-1', 'U2-3', 'U4-1']);
    expect(pinsOf(b, 'IO1')).toEqual(['U2-3', 'U4-1']);
  });

  it('designator mode reports R13 removed and IO1 touched', () => {
    const r = diffModels(a, b, 'designator');
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.removed.map((c) => c.designator)).toContain('R13');
    expect(r.value.touchedNets).toContain('IO1');
    const text = formatDiffReport(r.value);
    const t = diffModels(a, b, 'topology');
    if (!t.ok) throw new Error(t.error.message);
    writeFileSync(
      join(tmpdir(), 'diff_AB.txt'),
      `== designator ==\n${text}\n\n== topology ==\n${formatDiffReport(t.value)}\n` +
        `topology: added=${t.value.added.length} removed=${t.value.removed.length} ` +
        `rewired=${t.value.rewired.length} changed=${t.value.changed.length} touched=${t.value.touchedNets.join(',')}\n`,
      'utf-8',
    );
  });
});
