// KiCad adapter: finds kicad-cli, checks it and exports a schematic netlist with it.
// Node-only (child process, files). Never throws: failures are returned as { ok: false, error }.
// Runs with the current user's rights, never through a shell, and never writes into the project folder.
import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, delimiter, join } from 'node:path';

export type KicadErrorCode =
  | 'NOT_FOUND'
  | 'NOT_EXECUTABLE'
  | 'TOO_OLD'
  | 'TIMEOUT'
  | 'EXPORT_FAILED'
  | 'EMPTY_OUTPUT'
  | 'NO_SCHEMATIC';

export interface KicadError {
  code: KicadErrorCode;
  /** English summary (the UI shows its own text per code and appends `detail`). */
  message: string;
  /** What the message is about: a file name, a version or the first lines of the program's error output. */
  detail?: string;
}

export type KicadResult<T> = { ok: true; value: T } | { ok: false; error: KicadError };

export interface KicadCliInfo {
  path: string;
  version: string;
}

export interface RunResult {
  /** Exit code, or null when the program could not be started or was stopped. */
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** Error code of a failed start, for example ENOENT, EACCES or EPERM. */
  errno?: string;
}

export type RunFn = (file: string, args: readonly string[], opts: { timeoutMs: number }) => Promise<RunResult>;

export const CHECK_TIMEOUT_MS = 10_000;
export const EXPORT_TIMEOUT_MS = 60_000;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;

/**
 * Full path of a Windows system program (for example tasklist.exe). Looking it up through PATH fails on computers
 * whose PATH was changed, so the system folder is used when the file is there.
 */
export function systemTool(name: string): string {
  if (process.platform !== 'win32') return name;
  const full = join(process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows', 'System32', name);
  return existsSync(full) ? full : name;
}

/** Runs a program without a shell, hidden, with a timeout and an output limit. */
export const runFile: RunFn = (file, args, { timeoutMs }) =>
  new Promise<RunResult>((resolve) => {
    execFile(
      file,
      [...args],
      { shell: false, windowsHide: true, timeout: timeoutMs, maxBuffer: MAX_OUTPUT_BYTES, encoding: 'utf8' },
      (err, stdout, stderr) => {
        if (!err) {
          resolve({ code: 0, stdout, stderr, timedOut: false });
          return;
        }
        const e = err as NodeJS.ErrnoException & { killed?: boolean };
        if (typeof e.code === 'number') {
          resolve({ code: e.code, stdout: stdout ?? '', stderr: stderr ?? '', timedOut: false });
          return;
        }
        resolve({
          code: null,
          stdout: stdout ?? '',
          stderr: stderr ?? '',
          timedOut: e.killed === true,
          ...(typeof e.code === 'string' ? { errno: e.code } : {}),
        });
      },
    );
  });

// ---- netlist text -------------------------------------------------------------------------------------------

/**
 * The exported netlist contains `(date "...")`, which differs between two exports of the same design.
 * Replace it with a fixed text so identical designs give identical text (and the same hash).
 */
export function normalizeKicadNetlist(text: string): string {
  return text.replace(/^([ \t]*)\(date[ \t]+"[^"\r\n]*"\)/m, '$1(date "")');
}

// ---- finding kicad-cli --------------------------------------------------------------------------------------

export interface FsDeps {
  exists(path: string): boolean;
  /** Names of the entries of a directory; an empty list when it cannot be read. */
  readDir(path: string): string[];
}

export const realFsDeps: FsDeps = {
  exists: (p) => {
    try {
      return existsSync(p);
    } catch {
      return false;
    }
  },
  readDir: (p) => {
    try {
      return readdirSync(p);
    } catch {
      return [];
    }
  },
};

export interface FindOptions {
  /** Path chosen by the user in the settings; used first when the file exists. */
  savedPath?: string | null;
  env?: NodeJS.ProcessEnv;
  deps?: FsDeps;
  platform?: NodeJS.Platform;
  /** Install folders that KiCad's installer recorded in the registry (the folder that contains in). */
  installDirs?: string[];
}

export interface FoundCli {
  path: string;
  source: 'setting' | 'path' | 'installed';
}

function numericParts(name: string): number[] {
  return (name.match(/\d+/g) ?? []).map(Number);
}

/** Highest version first: "10.0" before "9.0" before "8.0.4". */
function byVersionDesc(a: string, b: string): number {
  const pa = numericParts(a);
  const pb = numericParts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (d !== 0) return d;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Install folders below one root: <root>/<KiCad*>/bin and <root>/<KiCad*>/<version>/bin, newest version first. */
function kicadBinDirs(root: string, deps: FsDeps, sep: string): string[] {
  const out: string[] = [];
  for (const name of deps.readDir(root).filter((n) => /kicad/i.test(n)).sort(byVersionDesc)) {
    const dir = root.endsWith(sep) ? `${root}${name}` : `${root}${sep}${name}`;
    out.push(`${dir}${sep}bin`);
    for (const v of deps.readDir(dir).filter((n) => /^\d/.test(n)).sort(byVersionDesc)) out.push(`${dir}${sep}${v}${sep}bin`);
  }
  return out;
}

/** Finds kicad-cli: the saved path, then PATH, then the usual install folders, then every drive. */
export function findKicadCli(opts: FindOptions = {}): FoundCli | null {
  const deps = opts.deps ?? realFsDeps;
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const win = platform === 'win32';
  const exe = win ? 'kicad-cli.exe' : 'kicad-cli';
  const sep = win ? '\\' : '/';

  const saved = opts.savedPath?.trim();
  if (saved && deps.exists(saved)) return { path: saved, source: 'setting' };

  const pathVar = env.PATH ?? env.Path ?? '';
  for (const dir of pathVar.split(delimiter).filter((d) => d !== '')) {
    const candidate = `${dir.replace(/[\\/]+$/, '')}${sep}${exe}`;
    if (deps.exists(candidate)) return { path: candidate, source: 'path' };
  }

  for (const dir of opts.installDirs ?? []) {
    const candidate = `${dir.replace(/[\\/]+$/, '')}${sep}bin${sep}${exe}`;
    if (deps.exists(candidate)) return { path: candidate, source: 'installed' };
  }

  const roots: string[] = [];
  for (const v of [env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432]) if (v) roots.push(v);
  if (env.LOCALAPPDATA) roots.push(`${env.LOCALAPPDATA}${sep}Programs`);
  const tryRoots = (list: string[]): FoundCli | null => {
    for (const root of list) {
      for (const bin of kicadBinDirs(root, deps, sep)) {
        const candidate = `${bin}${sep}${exe}`;
        if (deps.exists(candidate)) return { path: candidate, source: 'installed' };
      }
    }
    return null;
  };
  const found = tryRoots([...new Set(roots)]);
  if (found || !win) return found;

  // Last resort on Windows: a KiCad folder in the root of any drive (for example D:\KiCad).
  const drives: string[] = [];
  for (let c = 'C'.charCodeAt(0); c <= 'Z'.charCodeAt(0); c++) {
    const root = `${String.fromCharCode(c)}:\\`;
    if (deps.exists(root)) drives.push(root);
  }
  return tryRoots(drives);
}

// ---- running it ---------------------------------------------------------------------------------------------

const NOT_EXECUTABLE_ERRNO = new Set(['EACCES', 'EPERM', 'UNKNOWN', 'EBUSY', 'ENOEXEC', 'EISDIR', 'ELOOP', 'EMFILE']);

function firstLines(text: string, n = 4): string {
  return text
    .split(/\r\n|\r|\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .slice(0, n)
    .join(' | ')
    .slice(0, 600);
}

/** Turns a failed run into a KicadError; null when the program ran and exited with 0. */
function runFailure(r: RunResult, cli: string, what: string): KicadError | null {
  if (r.timedOut) {
    return { code: 'TIMEOUT', message: `${what} did not finish in time`, detail: basename(cli) };
  }
  if (r.code === null) {
    if (r.errno === 'ENOENT') return { code: 'NOT_FOUND', message: `${cli} does not exist`, detail: cli };
    if (r.errno !== undefined && NOT_EXECUTABLE_ERRNO.has(r.errno)) {
      return {
        code: 'NOT_EXECUTABLE',
        message: `${cli} cannot be started (${r.errno}): no permission, or blocked by security software`,
        detail: cli,
      };
    }
    return { code: 'NOT_EXECUTABLE', message: `${cli} could not be started${r.errno ? ` (${r.errno})` : ''}`, detail: cli };
  }
  if (r.code !== 0) {
    return { code: 'EXPORT_FAILED', message: `${what} failed with exit code ${r.code}`, detail: firstLines(r.stderr || r.stdout) };
  }
  return null;
}

/** Runs `version` and `sch export netlist --help` to learn the version and to confirm that netlists can be exported. */
export async function checkKicadCli(cli: string, run: RunFn = runFile): Promise<KicadResult<KicadCliInfo>> {
  const v = await run(cli, ['version'], { timeoutMs: CHECK_TIMEOUT_MS });
  const vFail = runFailure(v, cli, 'kicad-cli version');
  if (vFail) return { ok: false, error: vFail };
  const version = firstLines(v.stdout, 1);
  const h = await run(cli, ['sch', 'export', 'netlist', '--help'], { timeoutMs: CHECK_TIMEOUT_MS });
  const hFail = runFailure(h, cli, 'kicad-cli sch export netlist');
  if (hFail || !/netlist/i.test(h.stdout + h.stderr)) {
    if (hFail && (hFail.code === 'TIMEOUT' || hFail.code === 'NOT_EXECUTABLE' || hFail.code === 'NOT_FOUND')) return { ok: false, error: hFail };
    return {
      ok: false,
      error: { code: 'TOO_OLD', message: `kicad-cli ${version} cannot export netlists; KiCad 7 or newer is needed`, detail: version },
    };
  }
  return { ok: true, value: { path: cli, version } };
}

export interface ExportOptions {
  run?: RunFn;
  timeoutMs?: number;
  /** Where the temporary directory is created (default: the OS temp directory). */
  tempRoot?: string;
}

/**
 * Exports the netlist of a schematic (`kicadsexpr` format) and returns its normalized text.
 * The output goes to a new temporary directory that is removed afterwards; the project folder is never written.
 */
export async function exportKicadNetlist(cli: string, schPath: string, opts: ExportOptions = {}): Promise<KicadResult<string>> {
  const run = opts.run ?? runFile;
  try {
    const st = await stat(schPath);
    if (!st.isFile()) throw new Error('not a file');
  } catch {
    return { ok: false, error: { code: 'NO_SCHEMATIC', message: `The schematic ${schPath} does not exist`, detail: schPath } };
  }
  let dir: string | undefined;
  try {
    dir = await mkdtemp(join(opts.tempRoot ?? tmpdir(), 'spice-rewind-kicad-'));
    const out = join(dir, 'netlist.net');
    const r = await run(cli, ['sch', 'export', 'netlist', '--format', 'kicadsexpr', '-o', out, schPath], {
      timeoutMs: opts.timeoutMs ?? EXPORT_TIMEOUT_MS,
    });
    const fail = runFailure(r, cli, 'The netlist export');
    if (fail) return { ok: false, error: fail };
    let text: string;
    try {
      text = await readFile(out, 'utf8');
    } catch {
      return { ok: false, error: { code: 'EMPTY_OUTPUT', message: 'kicad-cli finished but wrote no netlist', detail: basename(schPath) } };
    }
    if (text.trim() === '') {
      return { ok: false, error: { code: 'EMPTY_OUTPUT', message: 'kicad-cli wrote an empty netlist', detail: basename(schPath) } };
    }
    return { ok: true, value: normalizeKicadNetlist(text.replace(/^\uFEFF/, '')) };
  } catch (e) {
    return { ok: false, error: { code: 'EXPORT_FAILED', message: 'The netlist export could not be prepared', detail: e instanceof Error ? e.message : String(e) } };
  } finally {
    if (dir) {
      try {
        await rm(dir, { recursive: true, force: true });
      } catch (e) {
        console.error(`kicadCli: cannot remove the temporary directory ${dir}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
}
