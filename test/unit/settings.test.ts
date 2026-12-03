import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, loadSettings, sanitizeSettings, saveSettings } from '../../src/main/settings';

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'sr-settings-'));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('desktop settings', () => {
  it('returns defaults when the file is missing or corrupt', async () => {
    const d = tmp();
    expect(await loadSettings(join(d, 'none.json'))).toEqual(DEFAULT_SETTINGS);
    writeFileSync(join(d, 'bad.json'), '{not json');
    expect(await loadSettings(join(d, 'bad.json'))).toEqual(DEFAULT_SETTINGS);
  });

  it('round-trips through an atomic write and leaves no temp file', async () => {
    const file = join(tmp(), 'sub', 'settings.json');
    await saveSettings(file, { folder: 'D:\\设计\\板子', reducedEffects: true });
    expect(await loadSettings(file)).toEqual({ folder: 'D:\\设计\\板子', reducedEffects: true });
    expect(() => readFileSync(`${file}.tmp`)).toThrow();
  });

  it('drops unknown and ill-typed fields', () => {
    expect(sanitizeSettings({ folder: 42, reducedEffects: 'yes', extra: 1 })).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ folder: null }, { folder: 'x', reducedEffects: true })).toEqual({ folder: null, reducedEffects: true });
  });
});
