// UI color theme: two user-chosen colors (foreground, background); the rest is derived in CSS/JS.
// The default amber theme sets no inline overrides, so it keeps the exact stylesheet values.

export interface Theme {
  /** Preset id, or "custom" when the colors match no preset. */
  id: string;
  fg: string;
  bg: string;
}

export const THEME_PRESETS: readonly Theme[] = [
  { id: 'amber', fg: '#ffb000', bg: '#0b0702' },
  { id: 'green', fg: '#33ff66', bg: '#020b04' },
  { id: 'blue', fg: '#4dd2ff', bg: '#02080d' },
  { id: 'white', fg: '#e6e6e6', bg: '#0a0a0a' },
  { id: 'purple', fg: '#c792ff', bg: '#08040d' },
];

export const DEFAULT_THEME: Theme = THEME_PRESETS[0] as Theme;
export const THEME_STORAGE_KEY = 'spiceRewind.theme';

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function isHex(v: unknown): v is string {
  return typeof v === 'string' && HEX_RE.test(v);
}

/** "#ffb000" -> "255, 176, 0" (for rgba(var(--fg-rgb), a)). */
export function hexToRgbTriplet(hex: string): string {
  if (!isHex(hex)) throw new Error(`Not a #rrggbb color: ${String(hex)}`);
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ');
}

/** WCAG relative luminance of a #rrggbb color (0 = black, 1 = white). */
export function relativeLuminance(hex: string): number {
  if (!isHex(hex)) throw new Error(`Not a #rrggbb color: ${String(hex)}`);
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two colors, 1 (identical) to 21 (black on white). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Minimum contrast between text and background (WCAG AA for normal text). */
export const MIN_CONTRAST = 4.5;

export function hasEnoughContrast(fg: string, bg: string): boolean {
  return contrastRatio(fg, bg) >= MIN_CONTRAST;
}

/** Builds a theme from two colors; the id is the matching preset or "custom". */
export function makeTheme(fg: string, bg: string): Theme {
  const f = fg.toLowerCase();
  const b = bg.toLowerCase();
  const preset = THEME_PRESETS.find((p) => p.fg === f && p.bg === b);
  return preset ?? { id: 'custom', fg: f, bg: b };
}

/** Anything invalid falls back to the default theme. */
export function sanitizeTheme(raw: unknown): Theme {
  const r = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  return isHex(r.fg) && isHex(r.bg) && hasEnoughContrast(r.fg, r.bg) ? makeTheme(r.fg, r.bg) : DEFAULT_THEME;
}

const VAR_NAMES = ['--fg', '--bg', '--fg-rgb', '--fg-dim', '--border', '--bg-pane', '--bg-center'] as const;

/** CSS variable overrides for a theme; empty for the default theme. */
export function themeVars(theme: Theme): Record<string, string> {
  if (theme.fg === DEFAULT_THEME.fg && theme.bg === DEFAULT_THEME.bg) return {};
  const { fg, bg } = theme;
  return {
    '--fg': fg,
    '--bg': bg,
    '--fg-rgb': hexToRgbTriplet(fg),
    '--fg-dim': `color-mix(in srgb, ${fg} 78%, ${bg})`,
    '--border': `color-mix(in srgb, ${fg} 45%, ${bg})`,
    '--bg-pane': `color-mix(in srgb, ${fg} 4%, ${bg})`,
    '--bg-center': `color-mix(in srgb, ${fg} 7%, ${bg})`,
  };
}

export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  const vars = themeVars(theme);
  for (const name of VAR_NAMES) {
    const value = vars[name];
    if (value === undefined) root.style.removeProperty(name);
    else root.style.setProperty(name, value);
  }
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch (e) {
    console.warn('theme: localStorage unavailable:', e);
    return undefined;
  }
}

export function loadTheme(storage: StorageLike | undefined = defaultStorage()): Theme {
  if (!storage) return DEFAULT_THEME;
  try {
    const raw = storage.getItem(THEME_STORAGE_KEY);
    return raw ? sanitizeTheme(JSON.parse(raw)) : DEFAULT_THEME;
  } catch (e) {
    console.warn('theme: cannot read saved theme:', e);
    return DEFAULT_THEME;
  }
}

export function saveTheme(theme: Theme, storage: StorageLike | undefined = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(THEME_STORAGE_KEY, JSON.stringify({ fg: theme.fg, bg: theme.bg }));
  } catch (e) {
    console.warn('theme: cannot save theme:', e);
  }
}