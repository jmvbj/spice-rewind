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
    await saveSettings(file, { folder: 'D:\\设计\\板子', reducedEffects: true, language: 'zh', sound: false });
    expect(await loadSettings(file)).toEqual({ folder: 'D:\\设计\\板子', reducedEffects: true, language: 'zh', sound: false });
    expect(() => readFileSync(`${file}.tmp`)).toThrow();
  });

  it('drops unknown and ill-typed fields', () => {
    expect(sanitizeSettings({ folder: 42, reducedEffects: 'yes', extra: 1 })).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ language: 'fr' }).language).toBe('en');
    expect(sanitizeSettings({ language: 'fr' }, { ...DEFAULT_SETTINGS, language: 'zh' }).language).toBe('zh');
    expect(sanitizeSettings({ language: 'zh' }).language).toBe('zh');
    expect(sanitizeSettings({ folder: 'a' }).language).toBe('en'); // old settings file without the field
    expect(sanitizeSettings({ folder: null }, { folder: 'x', reducedEffects: true, language: 'zh', sound: false })).toEqual({ folder: null, reducedEffects: true, language: 'zh', sound: false });
  });

  it('defaults sound to true and validates its type', () => {
    expect(DEFAULT_SETTINGS.sound).toBe(true);
    expect(sanitizeSettings({ folder: 'a' }).sound).toBe(true);
    expect(sanitizeSettings({ sound: false }).sound).toBe(false);
    expect(sanitizeSettings({ sound: 'no' }).sound).toBe(true);
    expect(sanitizeSettings({ sound: 0 }, { ...DEFAULT_SETTINGS, sound: false }).sound).toBe(false);
  });
});
