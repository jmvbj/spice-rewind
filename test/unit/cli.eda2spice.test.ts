import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';

// Requirements 10.1, 10.5, 10.7
const cli = 'dist/cli/eda2spice.js';
const run = (args: string[], input?: string) =>
  spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', input });

describe('eda2spice CLI', () => {
  beforeAll(() => {
    const r = spawnSync(
      process.execPath,
      ['node_modules/vite/bin/vite.js', 'build', '-c', 'vite.cli.config.ts'],
      { encoding: 'utf8' },
    );
    if (r.status !== 0) throw new Error(`CLI build failed: ${r.stdout}${r.stderr}`);
  }, 60000);

  it('converts a file argument to Canonical_SPICE on stdout', () => {
    const r = run(['samples/versionA.net']);
    expect(r.status).toBe(0);
    expect(r.stdout.startsWith('* source: samples/versionA.net\n* format: protel\n')).toBe(true);
    expect(r.stdout).toMatch(/^R13 IO1 \+3\.3V 4\.7k R0603$/m);
  });

  it('reads stdin and produces the same netlist body', () => {
    const text = readFileSync('samples/versionA.net', 'utf8');
    const r = run([], text);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/^R13 IO1 \+3\.3V 4\.7k R0603$/m);
  });

  it('writes errors to stderr with a non-zero exit code and empty stdout', () => {
    const r = run([], '');
    expect(r.status).not.toBe(0);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('eda2spice:');
    const missing = run(['samples/does-not-exist.net']);
    expect(missing.status).not.toBe(0);
    expect(missing.stdout).toBe('');
  });
});
