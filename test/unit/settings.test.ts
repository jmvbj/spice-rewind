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
    await saveSettings(file, { folders: ['D:\\设计\\板子', 'E:\\另一个'], kicadCliPath: 'D:\\Kicad\\bin\\kicad-cli.exe', jlcCliPath: 'D:\\lceda-pro\\lceda-pro.exe', reducedEffects: true, language: 'zh', sound: false, openAtLogin: false, closeToTray: true, jlcDailyBackup: true });
    expect(await loadSettings(file)).toEqual({ folders: ['D:\\设计\\板子', 'E:\\另一个'], kicadCliPath: 'D:\\Kicad\\bin\\kicad-cli.exe', jlcCliPath: 'D:\\lceda-pro\\lceda-pro.exe', reducedEffects: true, language: 'zh', sound: false, openAtLogin: false, closeToTray: true, jlcDailyBackup: true });
    expect(() => readFileSync(`${file}.tmp`)).toThrow();
  });

  it('drops unknown and ill-typed fields', () => {
    expect(sanitizeSettings({ folders: 42, folder: 42, reducedEffects: 'yes', extra: 1 })).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ language: 'fr' }).language).toBe('en');
    expect(sanitizeSettings({ language: 'fr' }, { ...DEFAULT_SETTINGS, language: 'zh' }).language).toBe('zh');
    expect(sanitizeSettings({ language: 'zh' }).language).toBe('zh');
    expect(sanitizeSettings({ folders: ['a'] }).language).toBe('en'); // old settings file without the field
    expect(sanitizeSettings({ folders: [] }, { folders: ['x'], kicadCliPath: null, jlcCliPath: null, reducedEffects: true, language: 'zh', sound: false, openAtLogin: false, closeToTray: true, jlcDailyBackup: true })).toEqual({ folders: [], kicadCliPath: null, jlcCliPath: null, reducedEffects: true, language: 'zh', sound: false, openAtLogin: false, closeToTray: true, jlcDailyBackup: true });
  });

  it('keeps a JLC EDA client path only when it is a non-blank string, or null', () => {
    expect(DEFAULT_SETTINGS.jlcCliPath).toBeNull();
    expect(sanitizeSettings({ jlcCliPath: '  D:\\lceda-pro\\lceda-pro.exe ' }).jlcCliPath).toBe('D:\\lceda-pro\\lceda-pro.exe');
    expect(sanitizeSettings({ jlcCliPath: '   ' }).jlcCliPath).toBeNull();
    expect(sanitizeSettings({ jlcCliPath: 5 }).jlcCliPath).toBeNull();
    expect(sanitizeSettings({ jlcCliPath: null }, { ...DEFAULT_SETTINGS, jlcCliPath: 'x' }).jlcCliPath).toBeNull();
    expect(sanitizeSettings({}, { ...DEFAULT_SETTINGS, jlcCliPath: 'x' }).jlcCliPath).toBe('x');
  });
  it('defaults the background options and validates their types', () => {
    expect(DEFAULT_SETTINGS.openAtLogin).toBe(false);
    expect(DEFAULT_SETTINGS.closeToTray).toBe(true);
    expect(DEFAULT_SETTINGS.jlcDailyBackup).toBe(true);
    const s = sanitizeSettings({ openAtLogin: true, closeToTray: false, jlcDailyBackup: 'yes' });
    expect([s.openAtLogin, s.closeToTray, s.jlcDailyBackup]).toEqual([true, false, true]);
  });
  it('defaults sound to true and validates its type', () => {
    expect(DEFAULT_SETTINGS.sound).toBe(true);
    expect(sanitizeSettings({ folders: ['a'] }).sound).toBe(true);
    expect(sanitizeSettings({ sound: false }).sound).toBe(false);
    expect(sanitizeSettings({ sound: 'no' }).sound).toBe(true);
    expect(sanitizeSettings({ sound: 0 }, { ...DEFAULT_SETTINGS, sound: false }).sound).toBe(false);
  });

  it('migrates the single folder of older versions to a list', () => {
    expect(sanitizeSettings({ folder: 'D:\\old' }).folders).toEqual(['D:\\old']);
    expect(sanitizeSettings({ folder: null }).folders).toEqual([]);
    expect(sanitizeSettings({ folder: '' }).folders).toEqual([]);
  });

  it('keeps a clean folder list: strings only, no blanks, no duplicates, at most 20', () => {
    expect(sanitizeSettings({ folders: ['a', 'a', '', '  ', 3, null, 'b'] }).folders).toEqual(['a', 'b']);
    const many = Array.from({ length: 30 }, (_, i) => `f${i}`);
    expect(sanitizeSettings({ folders: many }).folders).toHaveLength(20);
    expect(sanitizeSettings({}, { ...DEFAULT_SETTINGS, folders: ['kept'] }).folders).toEqual(['kept']);
  });

  it('keeps the chosen kicad-cli path as a clean string, or null', () => {
    expect(DEFAULT_SETTINGS.kicadCliPath).toBeNull();
    expect(sanitizeSettings({ kicadCliPath: '  D:\\Kicad\\bin\\kicad-cli.exe ' }).kicadCliPath).toBe('D:\\Kicad\\bin\\kicad-cli.exe');
    expect(sanitizeSettings({ kicadCliPath: '' }).kicadCliPath).toBeNull();
    expect(sanitizeSettings({ kicadCliPath: 5 }).kicadCliPath).toBeNull();
    expect(sanitizeSettings({ kicadCliPath: null }, { ...DEFAULT_SETTINGS, kicadCliPath: 'x' }).kicadCliPath).toBeNull();
    expect(sanitizeSettings({}, { ...DEFAULT_SETTINGS, kicadCliPath: 'kept' }).kicadCliPath).toBe('kept');
  });
});
