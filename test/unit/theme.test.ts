import { describe, expect, it } from 'vitest';
import {
  DEFAULT_THEME,
  contrastRatio,
  hasEnoughContrast,
  hexToRgbTriplet,
  isHex,
  MIN_CONTRAST,
  loadTheme,
  makeTheme,
  sanitizeTheme,
  saveTheme,
  THEME_PRESETS,
  THEME_STORAGE_KEY,
  themeVars,
} from '../../src/renderer/theme';

function memoryStorage(initial?: string) {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(THEME_STORAGE_KEY, initial);
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe('theme', () => {
  it('default theme matches the stylesheet defaults and needs no overrides', () => {
    expect(DEFAULT_THEME).toEqual({ id: 'amber', fg: '#ffb000', bg: '#0b0702' });
    expect(themeVars(DEFAULT_THEME)).toEqual({});
  });
  it('validates #rrggbb colors and converts them', () => {
    expect(isHex('#ffb000')).toBe(true);
    expect(isHex('ffb000')).toBe(false);
    expect(isHex('#fb0')).toBe(false);
    expect(isHex(5)).toBe(false);
    expect(hexToRgbTriplet('#ffb000')).toBe('255, 176, 0');
    expect(() => hexToRgbTriplet('nope')).toThrow();
  });
  it('recognizes presets case-insensitively and falls back to custom', () => {
    expect(makeTheme('#33FF66', '#020B04').id).toBe('green');
    expect(makeTheme('#123456', '#000000')).toEqual({ id: 'custom', fg: '#123456', bg: '#000000' });
  });
  it('produces overrides for a non-default theme', () => {
    const vars = themeVars(makeTheme('#33ff66', '#020b04'));
    expect(vars['--fg']).toBe('#33ff66');
    expect(vars['--bg']).toBe('#020b04');
    expect(vars['--fg-rgb']).toBe('51, 255, 102');
    expect(Object.keys(vars)).toContain('--border');
  });
  it('sanitizes bad input to the default theme', () => {
    expect(sanitizeTheme(null)).toEqual(DEFAULT_THEME);
    expect(sanitizeTheme({ fg: 'red', bg: '#000000' })).toEqual(DEFAULT_THEME);
    expect(sanitizeTheme({ fg: '#f0f0f0', bg: '#222222' }).id).toBe('custom');
  });
  it('round-trips through storage and survives corrupt data', () => {
    const s = memoryStorage();
    saveTheme(makeTheme('#4dd2ff', '#02080d'), s);
    expect(loadTheme(s).id).toBe('blue');
    expect(loadTheme(memoryStorage('{oops'))).toEqual(DEFAULT_THEME);
    expect(loadTheme(memoryStorage())).toEqual(DEFAULT_THEME);
    expect(loadTheme(undefined)).toEqual(DEFAULT_THEME);
  });
  it('has unique preset ids', () => {
    const ids = THEME_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('computes WCAG contrast ratios', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
    expect(contrastRatio('#ffb000', '#0b0702')).toBeGreaterThan(MIN_CONTRAST);
  });
  it('every preset is readable', () => {
    for (const p of THEME_PRESETS) expect(hasEnoughContrast(p.fg, p.bg)).toBe(true);
  });
  it('rejects low-contrast pairs and falls back to the default when loading them', () => {
    expect(hasEnoughContrast('#333333', '#222222')).toBe(false);
    expect(sanitizeTheme({ fg: '#333333', bg: '#222222' })).toEqual(DEFAULT_THEME);
  });
});