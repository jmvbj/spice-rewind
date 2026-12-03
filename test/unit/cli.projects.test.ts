import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('spicediff across projects', () => {
  it('refuses to compare netlists of different projects', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sr-cli-proj-'));
    try {
      const other = join(dir, 'other.net');
      writeFileSync(other, readFileSync('samples/versionA.net', 'utf8').split('RP2354A').join('STM32F103C8'), 'utf8');
      const r = spawnSync(process.execPath, ['dist/cli/spicediff.js', 'samples/versionA.net', other], { encoding: 'utf8' });
      expect(r.status).toBe(1);
      expect(r.stdout).toBe('');
      expect(r.stderr).toContain('different projects');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});