import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Requirements 10.2, 10.3, 10.5, 10.7
const cli = 'dist/cli/spicediff.js';
const run = (args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
const gen = (file: string) =>
  spawnSync(process.execPath, ['dist/cli/eda2spice.js', file], { encoding: 'utf8' }).stdout;

describe('spicediff CLI', () => {
  it('diffs two netlist files in designator mode', () => {
    const r = run(['samples/versionA.net', 'samples/versionB.net']);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/^- R13\b/m);
  });

  it('accepts --mode topology', () => {
    const r = run(['--mode', 'topology', 'samples/versionA.net', 'samples/versionB.net']);
    expect(r.status).toBe(0);
    expect(r.stdout.length).toBeGreaterThan(0);
  });

  it('identical inputs report no differences', () => {
    const r = run(['samples/versionA.net', 'samples/versionA.net']);
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe('No differences.');
  });

  it('rejects a bad mode, wrong arg count and missing files via stderr', () => {
    for (const args of [
      ['--mode', 'bogus', 'samples/versionA.net', 'samples/versionB.net'],
      ['samples/versionA.net'],
      ['samples/versionA.net', 'samples/does-not-exist.net'],
    ]) {
      const r = run(args);
      expect(r.status).not.toBe(0);
      expect(r.stdout).toBe('');
      expect(r.stderr).toContain('spicediff:');
    }
  });

  it('detects Canonical_SPICE input via the * header', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sdiff-'));
    try {
      const spice = join(dir, 'a.cir');
      writeFileSync(spice, gen('samples/versionA.net'), 'utf8');
      const r = run([spice, 'samples/versionB.net']);
      expect(r.status).toBe(0);
      expect(r.stdout).toMatch(/^- R13\b/m);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
