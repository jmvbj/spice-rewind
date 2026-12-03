import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Requirements 10.4, 10.5, 10.6, 10.7
const run = (tool: string, args: string[], input?: string) =>
  spawnSync(process.execPath, [`dist/cli/${tool}.js`, ...args], { encoding: 'utf8', input });

describe('spiceaudit CLI', () => {
  it('exits 2 when a finding has error severity (0 ohm resistor from power to ground)', () => {
    const spice = ['* source: t', '* format: protel', '* components: 1', '* nets: 2', 'R1 +3.3V 0 0 R0603', ''].join('\n');
    const r = run('spiceaudit', [], spice);
    expect(r.status).toBe(2);
    expect(r.stdout).toMatch(/\[error\] power-ground-short/);
  });

  it('reports warnings for versionB without failing', () => {
    const r = run('spiceaudit', ['samples/versionB.net']);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/\[warn\] floating-pin/);
    expect(r.stdout).toContain('IO2');
  });

  it('exits 0 for versionA', () => {
    const r = run('spiceaudit', ['samples/versionA.net']);
    expect(r.status).toBe(0);
    expect(r.stdout).not.toContain('[error]');
  });

  it('accepts Canonical_SPICE piped from eda2spice', () => {
    const spice = run('eda2spice', ['samples/versionA.net']);
    expect(spice.status).toBe(0);
    const r = run('spiceaudit', [], spice.stdout);
    expect(r.status).toBe(0);
  });

  it('accepts raw netlist on stdin', () => {
    const r = run('spiceaudit', [], readFileSync('samples/versionB.net', 'utf8'));
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('floating-pin');
  });

  it('gives identical findings for a netlist and for its Canonical_SPICE text (no pipeline blind spot)', () => {
    for (const f of ['versionA.net', 'versionB.net', 'versionC.net']) {
      const direct = run('spiceaudit', [`samples/${f}`]);
      const spice = run('eda2spice', [`samples/${f}`]);
      const piped = run('spiceaudit', [], spice.stdout);
      expect(piped.status, f).toBe(direct.status);
      expect(piped.stdout, f).toBe(direct.stdout);
    }
  });

  it('exits 1 with stderr on empty or missing input', () => {
    const r = run('spiceaudit', [], '');
    expect(r.status).toBe(1);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('spiceaudit:');
    expect(run('spiceaudit', ['samples/does-not-exist.net']).status).toBe(1);
  });
});
