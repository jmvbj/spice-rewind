// Feature: spice-rewind, Performance: parse + generate + diff + audit of ~4500 lines < 1000 ms
// **Validates: Requirements 16.1, 17.7**
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseNetlist } from '../../src/core/parse';
import { generateSpice } from '../../src/core/generateSpice';
import { diffModels } from '../../src/core/diff';
import { audit } from '../../src/core/audit';
import { DEFAULT_RULES } from '../../src/core/rules';

const LIMIT_MS = 1000;

function run(textA: string, textB: string): { total: number; lines: string[] } {
  const lines: string[] = [];
  const t0 = performance.now();
  const ra = parseNetlist(textA, 'versionA.net');
  const rb = parseNetlist(textB, 'versionB.net');
  const t1 = performance.now();
  if (!ra.ok || !rb.ok) throw new Error('sample netlists failed to parse');
  const sa = generateSpice(ra.value);
  const sb = generateSpice(rb.value);
  const t2 = performance.now();
  const d1 = diffModels(ra.value, rb.value, 'designator');
  const t3 = performance.now();
  const d2 = diffModels(ra.value, rb.value, 'topology');
  const t4 = performance.now();
  const f = audit(rb.value, DEFAULT_RULES);
  const t5 = performance.now();
  expect(sa.length).toBeGreaterThan(0);
  expect(sb.length).toBeGreaterThan(0);
  expect(d1.ok).toBe(true);
  expect(d2.ok).toBe(true);
  expect(Array.isArray(f)).toBe(true);
  lines.push(
    `parse(A+B)=${(t1 - t0).toFixed(1)}ms`,
    `generate(A+B)=${(t2 - t1).toFixed(1)}ms`,
    `diff(designator)=${(t3 - t2).toFixed(1)}ms`,
    `diff(topology)=${(t4 - t3).toFixed(1)}ms`,
    `audit=${(t5 - t4).toFixed(1)}ms`,
    `total=${(t5 - t0).toFixed(1)}ms`,
  );
  return { total: t5 - t0, lines };
}

describe('performance (Req 16.1)', () => {
  it('parse + generate + diff (both modes) + audit of ~4500-line netlists under 1000 ms', () => {
    const textA = readFileSync(join(process.cwd(), 'samples', 'versionA.net'), 'utf8');
    const textB = readFileSync(join(process.cwd(), 'samples', 'versionB.net'), 'utf8');
    const lineCount = textA.split(/\r?\n/).length;
    expect(lineCount).toBeGreaterThan(4000);

    run(textA, textB); // warm-up (JIT); not counted
    const { total, lines } = run(textA, textB);
    const report = [`lines A=${lineCount}`, ...lines].join('\n');
    writeFileSync(join(tmpdir(), 'perf.txt'), report + '\n', 'utf8');
    console.log(report);
    expect(total).toBeLessThan(LIMIT_MS);
  });
});
