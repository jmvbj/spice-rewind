// JLC EDA adapter: finds the client's command line, checks it and exports a Protel2 netlist through it.
// Node-only (child process, files, registry query). Never throws: failures are returned as { ok: false, error }.
// Runs with the current user's rights, never through a shell, works on a temporary copy of the project and
// never touches an editor window that the user has open.
import { cp, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { realFsDeps, runFile } from './kicadCli';
import { registryInstallDirs } from './installLocations';
import type { RegQueryFn } from './installLocations';
export { decodeRegOutput, parseRegValues, realRegQuery } from './installLocations';
export type { RegQueryFn } from './installLocations';
import type { FsDeps, RunFn, RunResult } from './kicadCli';

export type JlcErrorCode =
  | 'NOT_FOUND'
  | 'NOT_EXECUTABLE'
  | 'TOO_OLD'
  | 'TIMEOUT'
  | 'EDITOR_RUNNING'
  | 'OPEN_FAILED'
  | 'NO_SCHEMATIC'
  | 'EXPORT_FAILED'
  | 'EMPTY_OUTPUT';

export interface JlcError {
  code: JlcErrorCode;
  /** English summary (the UI shows its own text per code and appends `detail`). */
  message: string;
  detail?: string;
}

export type JlcResult<T> = { ok: true; value: T } | { ok: false; error: JlcError };

export interface JlcCliInfo {
  path: string;
  version: string;
}

export type JlcSource = 'setting' | 'path' | 'registry' | 'folder';

export interface FoundJlcCli {
  path: string;
  source: JlcSource;
}

/** The executable is `lceda-pro` in mainland China and `easyeda-pro` internationally. */
export const JLC_EXE_NAMES = ['lceda-pro.exe', 'easyeda-pro.exe'] as const;
/** The command line first shipped with this client version. */
export const MIN_JLC_VERSION: readonly [number, number, number] = [4, 1, 70];

export const CHECK_TIMEOUT_MS = 20_000;
export const OPEN_TIMEOUT_MS = 90_000;
export const EXPORT_TIMEOUT_MS = 180_000;
const SHORT_TIMEOUT_MS = 20_000;
/** Largest project folder that is copied for an `.eprj3` project. */
const MAX_COPY_BYTES = 512 * 1024 * 1024;

export function isJlcProjectFile(name: string): boolean {
  return /\.(eprj|eprj2|eprj3)$/i.test(name);
}

// ---- finding the client ---------------------------------------------------------------------------------------

export interface FindJlcOptions {
  /** Path chosen by the user in the settings; used first when the file exists. */
  savedPath?: string | null;
  env?: NodeJS.ProcessEnv;
  deps?: FsDeps;
  platform?: NodeJS.Platform;
  regQuery?: RegQueryFn;
}

const BRAND_RE = /lceda|easyeda|jlc/i;

function joinPath(dir: string, name: string, sep: string): string {
  return dir.replace(/[\\/]+$/, '') + sep + name;
}

/**
 * Finds the client: the saved path, then PATH, then the install folders that the installer registered, then
 * folders named like the product under the usual roots and every drive. Nothing here assumes a fixed location.
 */
export async function findJlcCli(opts: FindJlcOptions = {}): Promise<FoundJlcCli | null> {
  const deps = opts.deps ?? realFsDeps;
  const env = opts.env ?? process.env;
  const win = (opts.platform ?? process.platform) === 'win32';
  const sep = win ? '\\' : '/';
  const names: readonly string[] = win ? JLC_EXE_NAMES : JLC_EXE_NAMES.map((n) => n.replace(/\.exe$/, ''));

  const inDir = (dir: string): string | null => {
    for (const n of names) {
      const candidate = joinPath(dir, n, sep);
      if (deps.exists(candidate)) return candidate;
    }
    return null;
  };

  const saved = opts.savedPath?.trim();
  if (saved && deps.exists(saved)) return { path: saved, source: 'setting' };

  const pathVar = env.PATH ?? env.Path ?? '';
  for (const dir of pathVar.split(win ? ';' : ':').filter((d) => d !== '')) {
    const hit = inDir(dir);
    if (hit) return { path: hit, source: 'path' };
  }

  if (win) {
    for (const dir of await registryInstallDirs(opts.regQuery)) {
      const hit = inDir(dir);
      if (hit) return { path: hit, source: 'registry' };
    }
  }

  const roots: string[] = [];
  for (const v of [env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432]) if (v) roots.push(v);
  if (env.LOCALAPPDATA) roots.push(joinPath(env.LOCALAPPDATA, 'Programs', sep));
  if (win) {
    for (let c = 'C'.charCodeAt(0); c <= 'Z'.charCodeAt(0); c++) {
      const root = `${String.fromCharCode(c)}:\\`;
      if (deps.exists(root)) roots.push(root);
    }
  }
  for (const root of [...new Set(roots)]) {
    for (const entry of deps.readDir(root).filter((n) => BRAND_RE.test(n))) {
      const hit = inDir(joinPath(root, entry, sep));
      if (hit) return { path: hit, source: 'folder' };
    }
  }
  return null;
}

// ---- running it -----------------------------------------------------------------------------------------------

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

/** The command line understands forward slashes best; backslashes are easily mangled. */
function fwd(p: string): string {
  return p.replace(/\\/g, '/');
}

/** Turns "the program could not run" into an error; null when it ran (whatever its exit code was). */
function startFailure(r: RunResult, cli: string, what: string): JlcError | null {
  if (r.timedOut) return { code: 'TIMEOUT', message: `${what} did not finish in time`, detail: basename(cli) };
  if (r.code !== null) return null;
  if (r.errno === 'ENOENT') return { code: 'NOT_FOUND', message: `${cli} does not exist`, detail: cli };
  if (r.errno === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
    return { code: 'EXPORT_FAILED', message: `${what} produced more output than allowed`, detail: basename(cli) };
  }
  if (r.errno !== undefined && NOT_EXECUTABLE_ERRNO.has(r.errno)) {
    return {
      code: 'NOT_EXECUTABLE',
      message: `${cli} cannot be started (${r.errno}): no permission, or blocked by security software`,
      detail: cli,
    };
  }
  return { code: 'NOT_EXECUTABLE', message: `${cli} could not be started${r.errno ? ` (${r.errno})` : ''}`, detail: cli };
}

/** The client answers every command with one JSON object, after a blank line. */
function parseEnvelope(stdout: string): { ok: boolean; value?: unknown; message: string } | null {
  const t = stdout.trim();
  if (!t.startsWith('{')) return null;
  try {
    const j = JSON.parse(t) as { ok?: unknown; value?: unknown; error?: unknown };
    if (typeof j.ok !== 'boolean') return null;
    let message = '';
    if (typeof j.error === 'string') message = j.error;
    else if (j.error && typeof j.error === 'object') {
      const e = j.error as { code?: unknown; message?: unknown };
      message = [e.code, e.message].filter((x): x is string => typeof x === 'string').join(': ');
    }
    return { ok: j.ok, value: j.value, message };
  } catch {
    return null;
  }
}

/** Runs one client command and returns the `value` of its answer. `failCode` is the code for a failed answer. */
async function callCli(
  run: RunFn,
  cli: string,
  args: string[],
  timeoutMs: number,
  what: string,
  failCode: JlcErrorCode,
): Promise<JlcResult<unknown>> {
  const r = await run(cli, args, { timeoutMs });
  const start = startFailure(r, cli, what);
  if (start) return { ok: false, error: start };
  const env = parseEnvelope(r.stdout);
  if (env?.ok) return { ok: true, value: env.value };
  const text = [env?.message ?? '', r.stderr, env ? '' : r.stdout].join('\n');
  if (/REQUEST_TIMEOUT/.test(text)) return { ok: false, error: { code: 'TIMEOUT', message: `${what} did not finish in time`, detail: firstLines(text) } };
  for (const code of ['NO_SCHEMATIC', 'EMPTY_OUTPUT'] as const) {
    if (text.includes(code)) return { ok: false, error: { code, message: `${what} reported ${code}`, detail: firstLines(text) } };
  }
  return { ok: false, error: { code: failCode, message: `${what} failed`, detail: firstLines(text) || `exit code ${r.code ?? '?'}` } };
}

// ---- checking the client ------------------------------------------------------------------------------------

function versionAtLeast(v: readonly number[], min: readonly number[]): boolean {
  for (let i = 0; i < min.length; i++) {
    const d = (v[i] ?? 0) - (min[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return true;
}

/** Runs `--help`: the first line holds the version, the command list shows whether the command line exists. */
export async function checkJlcCli(cli: string, run: RunFn = runFile): Promise<JlcResult<JlcCliInfo>> {
  const r = await run(cli, ['--help'], { timeoutMs: CHECK_TIMEOUT_MS });
  const start = startFailure(r, cli, 'lceda-pro --help');
  if (start) return { ok: false, error: start };
  const text = `${r.stdout}\n${r.stderr}`;
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(firstLines(text, 3));
  const version = m ? `${m[1]}.${m[2]}.${m[3]}` : 'unknown';
  const hasCommands = /(^|\s)open(\s|$)/m.test(text) && /(^|\s)invoke(\s|$)/m.test(text);
  if (!m || !hasCommands || !versionAtLeast([Number(m[1]), Number(m[2]), Number(m[3])], MIN_JLC_VERSION)) {
    return {
      ok: false,
      error: {
        code: 'TOO_OLD',
        message: `This client (version ${version}) has no command line; JLC EDA ${MIN_JLC_VERSION.join('.')} or newer is needed`,
        detail: version,
      },
    };
  }
  return { ok: true, value: { path: cli, version } };
}

// ---- exporting ----------------------------------------------------------------------------------------------

/** One exported netlist: the schematic it belongs to and its Protel text. */
export interface JlcNetlist {
  schematic: string;
  text: string;
}

/**
 * Fixed script that runs inside the editor. It contains no user data.
 * It waits for the project to load, then exports every schematic (first page opened, Protel2 netlist).
 * When a netlist equals the one before it, the editor may not have switched documents yet: it waits a little.
 */
export const EXPORT_SCRIPT = `const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let schematics = [];
for (let i = 0; i < 120; i++) {
  const list = await eda.dmt_Schematic.getAllSchematicsInfo();
  schematics = Array.isArray(list) ? list.filter((s) => s && s.page && s.page[0]) : [];
  if (schematics.length > 0) break;
  await sleep(500);
}
if (schematics.length === 0) throw new Error('NO_SCHEMATIC');
const out = [];
let previous = null;
for (const s of schematics) {
  await eda.dmt_EditorControl.openDocument(s.page[0].uuid);
  let text = null;
  for (let i = 0; i < 40 && text === null; i++) {
    const file = await eda.sch_ManufactureData.getNetlistFile('netlist', 'Protel2');
    if (file) text = await file.text();
    else await sleep(500);
  }
  if (text === null) throw new Error('EMPTY_OUTPUT');
  for (let i = 0; i < 10 && previous !== null && text === previous; i++) {
    await sleep(500);
    const file = await eda.sch_ManufactureData.getNetlistFile('netlist', 'Protel2');
    if (file) text = await file.text();
  }
  previous = text;
  out.push({ schematic: String(s.name || s.uuid || ''), text });
}
return out;
`;

export interface JlcExportOptions {
  run?: RunFn;
  /** Where the temporary directory is created (default: the OS temp directory). */
  tempRoot?: string;
  openTimeoutMs?: number;
  exportTimeoutMs?: number;
  /**
   * Export even while the user's editor is open (the daily backup). The export still works on a copy in its own
   * hidden window, and the client is then never stopped.
   */
  allowOpenEditor?: boolean;
}

let queue: Promise<unknown> = Promise.resolve();
let busy = 0;

/** True while this app runs an export (the client is then running because of us, not because of the user). */
export function isJlcExportBusy(): boolean {
  return busy > 0;
}

/** One export at a time in the whole app: the client is a single background program. */
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const result = queue.then(fn, fn);
  queue = result.catch(() => undefined);
  return result;
}

async function folderSize(dir: string): Promise<number> {
  const { readdir } = await import('node:fs/promises');
  let total = 0;
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name === '.git' || e.name === '.spicerewind') continue;
    const p = join(dir, e.name);
    total += e.isDirectory() ? await folderSize(p) : (await stat(p)).size;
  }
  return total;
}

/** Copies the project to `dir` under an ASCII-only folder name and returns the path of the copy. */
async function copyProject(projectPath: string, dir: string): Promise<string> {
  const ext = extname(projectPath).toLowerCase();
  if (ext === '.eprj3') {
    const src = dirname(projectPath);
    if ((await folderSize(src)) > MAX_COPY_BYTES) throw new Error('The project folder is larger than 512 MB');
    const dst = join(dir, 'p');
    await cp(src, dst, { recursive: true, filter: (s) => !/(^|[\\/])(\.git|\.spicerewind)([\\/]|$)/.test(s) });
    return join(dst, basename(projectPath));
  }
  const dst = join(dir, `project${ext}`);
  await cp(projectPath, dst);
  return dst;
}

async function shutdown(run: RunFn, cli: string, sessionId: string | undefined, startedClient: boolean): Promise<void> {
  if (sessionId) {
    const c = await callCli(run, cli, ['session', 'close', '--session', sessionId, '--destroy', 'true'], SHORT_TIMEOUT_MS, 'closing the session', 'EXPORT_FAILED');
    if (!c.ok) console.error(`jlcCli: cannot close the session: ${c.error.message}: ${c.error.detail ?? ''}`);
  }
  // Stop the client only when this app started it, and never when the user has opened a window meanwhile.
  if (!startedClient) return;
  const list = await callCli(run, cli, ['session', 'list'], SHORT_TIMEOUT_MS, 'listing sessions', 'EXPORT_FAILED');
  if (list.ok && Array.isArray(list.value) && list.value.some((s) => (s as { origin?: unknown }).origin === 'user')) return;
  const stopped = await callCli(run, cli, ['stop'], SHORT_TIMEOUT_MS, 'stopping the client', 'EXPORT_FAILED');
  if (!stopped.ok) console.error(`jlcCli: cannot stop the client: ${stopped.error.message}: ${stopped.error.detail ?? ''}`);
}

/** Checks the value returned by the script: a non-empty list of Protel netlists. */
function asNetlists(value: unknown): JlcNetlist[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const out: JlcNetlist[] = [];
  for (const v of value) {
    const item = v as { schematic?: unknown; text?: unknown } | null;
    if (typeof item?.text !== 'string' || !/^\uFEFF?\s*PROTEL NETLIST/i.test(item.text)) return null;
    out.push({ schematic: typeof item.schematic === 'string' ? item.schematic : '', text: item.text.replace(/^\uFEFF/, '') });
  }
  return out;
}

async function exportInner(cli: string, projectPath: string, opts: JlcExportOptions): Promise<JlcResult<JlcNetlist[]>> {
  const run = opts.run ?? runFile;
  try {
    const st = await stat(projectPath);
    if (!st.isFile()) throw new Error('not a file');
  } catch {
    return { ok: false, error: { code: 'NO_SCHEMATIC', message: `The project ${projectPath} does not exist`, detail: projectPath } };
  }

  const doctor = await callCli(run, cli, ['doctor'], SHORT_TIMEOUT_MS, 'doctor', 'EXPORT_FAILED');
  if (!doctor.ok) return doctor;
  const editorOpen = (doctor.value as { connected?: unknown } | null)?.connected === true;
  if (editorOpen && opts.allowOpenEditor !== true) {
    return { ok: false, error: { code: 'EDITOR_RUNNING', message: 'JLC EDA is running; close it so the project can be backed up', detail: basename(cli) } };
  }

  let dir: string | undefined;
  let sessionId: string | undefined;
  let started = false;
  try {
    dir = await mkdtemp(join(opts.tempRoot ?? tmpdir(), 'spice-rewind-jlc-'));
    let target: string;
    try {
      target = await copyProject(projectPath, dir);
    } catch (e) {
      return { ok: false, error: { code: 'EXPORT_FAILED', message: 'The project could not be copied', detail: e instanceof Error ? e.message : String(e) } };
    }
    const scriptPath = join(dir, 'export.js');
    await writeFile(scriptPath, EXPORT_SCRIPT, 'utf8');

    started = true;
    const opened = await callCli(run, cli, ['open', '--path', fwd(target), '--headless', 'true'], opts.openTimeoutMs ?? OPEN_TIMEOUT_MS, 'opening the project', 'OPEN_FAILED');
    if (!opened.ok) return opened;
    const id = (opened.value as { sessionId?: unknown } | null)?.sessionId;
    if (typeof id !== 'string' || id === '') {
      return { ok: false, error: { code: 'OPEN_FAILED', message: 'The client did not return a session', detail: basename(projectPath) } };
    }
    sessionId = id;

    const timeout = opts.exportTimeoutMs ?? EXPORT_TIMEOUT_MS;
    const out = await callCli(
      run,
      cli,
      ['invoke', '--session', id, '--code-file', fwd(scriptPath), '--timeout', String(Math.max(1000, timeout - 5000))],
      timeout,
      'the netlist export',
      'EXPORT_FAILED',
    );
    if (!out.ok) return out;
    const netlists = asNetlists(out.value);
    if (!netlists) {
      return { ok: false, error: { code: 'EMPTY_OUTPUT', message: 'The client returned no Protel netlist', detail: basename(projectPath) } };
    }
    return { ok: true, value: netlists };
  } catch (e) {
    return { ok: false, error: { code: 'EXPORT_FAILED', message: 'The netlist export could not be prepared', detail: e instanceof Error ? e.message : String(e) } };
  } finally {
    if (started) {
      try {
        await shutdown(run, cli, sessionId, !editorOpen);
      } catch (e) {
        console.error(`jlcCli: shutdown failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (dir) {
      try {
        await rm(dir, { recursive: true, force: true });
      } catch (e) {
        console.error(`jlcCli: cannot remove the temporary directory ${dir}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
}

/**
 * Exports one Protel2 netlist per schematic of a JLC EDA project (`.eprj`, `.eprj2`, `.eprj3`).
 * Works on a temporary copy; refuses to run while the user's editor is open unless `allowOpenEditor` is set.
 */
export function exportJlcNetlist(cli: string, projectPath: string, opts: JlcExportOptions = {}): Promise<JlcResult<JlcNetlist[]>> {
  return exclusive(async () => {
    busy++;
    try {
      return await exportInner(cli, projectPath, opts);
    } finally {
      busy--;
    }
  });
}