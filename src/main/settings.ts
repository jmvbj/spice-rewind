// Persisted desktop settings (watched folders, reduced effects, language, sound). No Electron import, so it is unit-testable.
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { DesktopSettings } from './bridge';

export const MAX_FOLDERS = 20;

export const DEFAULT_SETTINGS: DesktopSettings = {
  folders: [],
  kicadCliPath: null,
  jlcCliPath: null,
  reducedEffects: false,
  language: 'en',
  sound: true,
  openAtLogin: false,
  closeToTray: true,
  jlcDailyBackup: true,
};

/** The folder list; a single `folder` from older versions becomes a list of one. Duplicates and non-strings are dropped. */
function sanitizeFolders(r: Record<string, unknown>, fallback: string[]): string[] {
  let raw: unknown[] | undefined;
  if (Array.isArray(r.folders)) raw = r.folders;
  else if (typeof r.folder === 'string') raw = [r.folder];
  else if (r.folder === null) raw = [];
  if (raw === undefined) return [...fallback];
  const out: string[] = [];
  for (const f of raw) if (typeof f === 'string' && f.trim() !== '' && !out.includes(f)) out.push(f);
  return out.slice(0, MAX_FOLDERS);
}

/** Keeps only known, well-typed fields; anything else falls back to the default. */
export function sanitizeSettings(raw: unknown, base: DesktopSettings = DEFAULT_SETTINGS): DesktopSettings {
  const r = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    folders: sanitizeFolders(r, base.folders),
    kicadCliPath: typeof r.kicadCliPath === 'string' && r.kicadCliPath.trim() !== '' ? r.kicadCliPath.trim() : r.kicadCliPath === null ? null : base.kicadCliPath,
    jlcCliPath: typeof r.jlcCliPath === 'string' && r.jlcCliPath.trim() !== '' ? r.jlcCliPath.trim() : r.jlcCliPath === null ? null : base.jlcCliPath,
    reducedEffects: typeof r.reducedEffects === 'boolean' ? r.reducedEffects : base.reducedEffects,
    language: r.language === 'en' || r.language === 'zh' ? r.language : base.language,
    sound: typeof r.sound === 'boolean' ? r.sound : base.sound,
    openAtLogin: typeof r.openAtLogin === 'boolean' ? r.openAtLogin : base.openAtLogin,
    closeToTray: typeof r.closeToTray === 'boolean' ? r.closeToTray : base.closeToTray,
    jlcDailyBackup: typeof r.jlcDailyBackup === 'boolean' ? r.jlcDailyBackup : base.jlcDailyBackup,
  };
}

/** Reads settings; a missing or corrupt file yields defaults (corruption is logged). */
export async function loadSettings(file: string): Promise<DesktopSettings> {
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      console.error(`settings: cannot read ${file}: ${e instanceof Error ? e.message : String(e)}`);
    }
    return { ...DEFAULT_SETTINGS };
  }
  try {
    return sanitizeSettings(JSON.parse(raw));
  } catch (e) {
    console.error(`settings: ${file} is not valid JSON, using defaults: ${e instanceof Error ? e.message : String(e)}`);
    return { ...DEFAULT_SETTINGS };
  }
}

/** Writes settings atomically (temp file then rename). Throws on I/O failure. */
export async function saveSettings(file: string, settings: DesktopSettings): Promise<void> {
  const tmp = `${file}.tmp`;
  try {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(tmp, JSON.stringify(settings, null, 2), 'utf8');
    await rename(tmp, file);
  } catch (e) {
    try {
      await rm(tmp, { force: true });
    } catch (cleanupErr) {
      console.error(`settings: failed to remove ${tmp}: ${cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr)}`);
    }
    throw e;
  }
}
