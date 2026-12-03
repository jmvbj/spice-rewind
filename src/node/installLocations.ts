// Where Windows programs were installed, according to the uninstall entries that their installers write.
// Node-only (runs `reg.exe`). Used to find kicad-cli and the JLC EDA client wherever the user installed them.
import { execFile } from 'node:child_process';
import { systemTool } from './kicadCli';
/** Reads values from the Windows uninstall registry; returns the raw `reg query` text ('' when nothing matches). */
export type RegQueryFn = (hive: 'HKLM64' | 'HKLM32' | 'HKCU', valueName: string) => Promise<string>;

const UNINSTALL_KEY = '\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall';

/** `reg.exe` writes in the console code page; try UTF-8, then GBK (Chinese Windows), then Latin-1. */
export function decodeRegOutput(buf: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    // not UTF-8: try the next one
  }
  try {
    return new TextDecoder('gbk').decode(buf);
  } catch {
    return buf.toString('latin1');
  }
}

export const realRegQuery: RegQueryFn = (hive, valueName) =>
  new Promise<string>((resolve) => {
    const key = (hive === 'HKCU' ? 'HKCU' : 'HKLM') + UNINSTALL_KEY;
    const args = ['query', key, '/s', '/v', valueName];
    if (hive === 'HKLM64') args.push('/reg:64');
    if (hive === 'HKLM32') args.push('/reg:32');
    execFile(
      systemTool('reg.exe'),
      args,
      { shell: false, windowsHide: true, timeout: 15_000, maxBuffer: 16 * 1024 * 1024, encoding: 'buffer' },
      (err, stdout) => {
        // Exit code 1 means "no match": not an error here.
        if (err && (err as { code?: unknown }).code !== 1) {
          resolve('');
          return;
        }
        resolve(decodeRegOutput(Buffer.isBuffer(stdout) ? stdout : Buffer.from(String(stdout))));
      },
    );
  });

/** The values of one registry value name in `reg query /s` output. */
export function parseRegValues(text: string, valueName: string): string[] {
  const escaped = valueName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^\\s+${escaped}\\s+REG_(?:EXPAND_)?SZ\\s+(.*)$`, 'i');
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = re.exec(line);
    const v = m?.[1]?.trim().replace(/^"(.*)"$/, '$1');
    if (v) out.push(v);
  }
  return out;
}

const REGISTRY_VALUES = ['InstallLocation', 'Inno Setup: App Path'] as const;

/**
 * The install folders recorded in the uninstall registry (machine 64-bit view, machine 32-bit view, current user).
 * A failing query is logged and skipped, so the caller can go on with other ways of searching.
 */
export async function registryInstallDirs(query: RegQueryFn = realRegQuery): Promise<string[]> {
  const out: string[] = [];
  for (const hive of ['HKLM64', 'HKLM32', 'HKCU'] as const) {
    for (const valueName of REGISTRY_VALUES) {
      let text = '';
      try {
        text = await query(hive, valueName);
      } catch (e) {
        console.error(`installLocations: registry query failed: ${e instanceof Error ? e.message : String(e)}`);
      }
      for (const dir of parseRegValues(text, valueName)) if (!out.includes(dir)) out.push(dir);
    }
  }
  return out;
}