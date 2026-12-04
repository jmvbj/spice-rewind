// Follows one JLC EDA project and decides when to take a snapshot (Node-only).
//
// The client cannot be asked for a netlist while the user has it open (this app never touches the user's
// editor), so a change is remembered and exported once the client is closed. A poll looks at the process list.
import { watch as chokidarWatch } from 'chokidar';
import type { FSWatcher } from 'chokidar';
import { readdir } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { runFile, systemTool } from './kicadCli';
import { isJlcExportBusy } from './jlcCli';
import type { JlcError, JlcNetlist, JlcResult } from './jlcCli';
import type { AddVersionResult, SnapshotMeta } from './snapshotStore';
import type { Warning } from '../core/index';

export type JlcProjectState = 'open' | 'closed' | 'exporting' | 'error';

export const DEFAULT_POLL_MS = 30 * 1000;
export const DEFAULT_SETTLE_MS = 5 * 1000;

export interface JlcProjectInfo {
  /** Project name: the file name without its extension. */
  name: string;
  folder: string;
  /** The project file that is exported (`.eprj`, `.eprj2` or `.eprj3`). */
  file: string;
  state: JlcProjectState;
  lastError?: JlcError;
}

export interface JlcProjectRef {
  file: string;
  name: string;
}

/** JLC projects in a folder: `.eprj` and `.eprj2` files in it, `.eprj3` files in it or one folder level down. */
export async function findJlcProjects(folder: string): Promise<JlcProjectRef[]> {
  const out: JlcProjectRef[] = [];
  const add = (dir: string, name: string): void => {
    out.push({ file: join(dir, name), name: basename(name, extname(name)) });
  };
  let entries;
  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch (e) {
    console.error(`jlcProject: cannot read ${folder}: ${e instanceof Error ? e.message : String(e)}`);
    return out;
  }
  for (const e of entries) {
    if (e.isFile() && /\.(eprj|eprj2|eprj3)$/i.test(e.name)) add(folder, e.name);
    if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
    const sub = join(folder, e.name);
    try {
      for (const f of await readdir(sub, { withFileTypes: true })) if (f.isFile() && /\.eprj3$/i.test(f.name)) add(sub, f.name);
    } catch (err) {
      console.error(`jlcProject: cannot read ${sub}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return out.sort((a, b) => a.file.localeCompare(b.file));
}

export interface ExportRequest {
  /** Export even while the user's editor is open (the daily backup). */
  allowOpenEditor?: boolean;
}
export type ExportFn = (projectFile: string, request?: ExportRequest) => Promise<JlcResult<JlcNetlist[]>>;

/**
 * The source path under which a schematic's netlist is stored. With one schematic it is the project file; with
 * several, `<project file> - <schematic name>` next to it, so every schematic has its own history.
 */
export function schematicSourcePath(projectFile: string, schematic: string, count: number): string {
  if (count <= 1) return projectFile;
  const safe = schematic.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || 'schematic';
  return join(dirname(projectFile), `${basename(projectFile)} - ${safe}`);
}
export type SinkFn = (projectFile: string, netlistText: string) => Promise<AddVersionResult>;
export type RunningFn = () => Promise<boolean>;

export interface JlcSnapshotOutcome {
  status: 'created' | 'duplicate' | 'parse-error' | 'error';
  error?: JlcError;
  meta?: SnapshotMeta;
}

export interface JlcWatcherCallbacks {
  onState?: (info: JlcProjectInfo) => void;
  onVersion?: (meta: SnapshotMeta, warnings: Warning[]) => void;
  onSkipped?: (info: { filePath: string; reason: 'duplicate' | 'parse-error'; meta?: SnapshotMeta }) => void;
  /** An export failed (reported once per attempt, never retried in a loop). */
  onError?: (error: JlcError, project: string) => void;
}

export interface JlcWatcherOptions {
  pollMs?: number;
  settleMs?: number;
  isEditorRunning?: RunningFn;
  usePolling?: boolean;
}

const EDITOR_PROCESS_RE = /^(lceda-pro|easyeda-pro)\.exe$/i;

/**
 * Whether the user's JLC EDA is running. While this app runs its own export the client is running because of
 * us, which does not count. Unknown (not Windows, or the process list is unavailable) counts as running, so
 * the export never starts against an editor that might be open.
 */
export const isEditorRunningDefault: RunningFn = async () => {
  if (isJlcExportBusy()) return false;
  if (process.platform !== 'win32') return true;
  const r = await runFile(systemTool('tasklist.exe'), ['/FO', 'CSV', '/NH'], { timeoutMs: 10_000 });
  if (r.code !== 0) return true;
  return r.stdout.split(/\r?\n/).some((line) => {
    const name = /^"([^"]+)"/.exec(line)?.[1];
    return name !== undefined && EDITOR_PROCESS_RE.test(name);
  });
};

export class JlcProjectWatcher {
  private watcher: FSWatcher | undefined;
  private pollTimer: NodeJS.Timeout | undefined;
  private stopped = false;
  private ticking = false;
  /** An export is needed: at start, and after every change of the project. */
  private pending = true;
  private lastChange = 0;
  private lastError: JlcError | undefined;
  private inFlight: Promise<JlcSnapshotOutcome> | undefined;
  private current: JlcProjectInfo;

  private constructor(
    readonly file: string,
    readonly name: string,
    private readonly exportFn: ExportFn,
    private readonly sink: SinkFn,
    private readonly callbacks: JlcWatcherCallbacks,
    private readonly options: JlcWatcherOptions,
  ) {
    this.current = { name, folder: dirname(file), file, state: 'closed' };
  }

  /** Starts following the project file. Resolves once the file watcher is ready; a first export, if due, runs in the background. */
  static async start(
    file: string,
    exportFn: ExportFn,
    sink: SinkFn,
    callbacks: JlcWatcherCallbacks = {},
    options: JlcWatcherOptions = {},
  ): Promise<JlcProjectWatcher> {
    const w = new JlcProjectWatcher(file, basename(file, extname(file)), exportFn, sink, callbacks, options);
    await w.begin();
    return w;
  }

  get info(): JlcProjectInfo {
    return { ...this.current };
  }

  private setState(state: JlcProjectState): void {
    this.current = { ...this.current, state };
    if (this.lastError && state !== 'exporting') this.current.lastError = this.lastError;
    else delete this.current.lastError;
    this.callbacks.onState?.(this.info);
  }

  private begin(): Promise<void> {
    return new Promise<void>((resolve) => {
      const isTree = /\.eprj3$/i.test(this.file);
      const w = chokidarWatch(isTree ? dirname(this.file) : this.file, {
        ignoreInitial: true,
        depth: isTree ? 3 : 0,
        usePolling: this.options.usePolling ?? false,
        ignored: (p: string) => /(^|[\\/])\.(spicerewind|git)([\\/]|$)/.test(p) || /\.(tmp|bak|lock)$/i.test(p),
      });
      this.watcher = w;
      const changed = (): void => {
        this.pending = true;
        this.lastChange = Date.now();
      };
      w.on('add', changed);
      w.on('change', changed);
      w.on('unlink', changed);
      w.on('error', (e: unknown) => console.error(`jlcProject(${this.name}): ${e instanceof Error ? e.message : String(e)}`));
      w.on('ready', () => {
        const every = this.options.pollMs ?? DEFAULT_POLL_MS;
        this.pollTimer = setInterval(() => void this.tick(), every);
        this.pollTimer.unref?.();
        // The first export takes about half a minute: start() must not wait for it.
        void this.tick();
        resolve();
      });
    });
  }

  private async isRunning(): Promise<boolean> {
    try {
      return await (this.options.isEditorRunning ?? isEditorRunningDefault)();
    } catch (e) {
      console.error(`jlcProject(${this.name}): process check failed: ${e instanceof Error ? e.message : String(e)}`);
      return true;
    }
  }

  /** One look: export when something changed, the editor is closed and the file has been quiet for a moment. */
  private async tick(): Promise<void> {
    if (this.stopped || this.ticking || this.inFlight) return;
    this.ticking = true;
    try {
      const running = await this.isRunning();
      if (this.stopped || this.inFlight) return;
      if (running) {
        if (this.current.state !== 'open') this.setState('open');
        return;
      }
      if (this.current.state === 'open') this.setState(this.lastError ? 'error' : 'closed');
      if (!this.pending) return;
      if (Date.now() - this.lastChange < (this.options.settleMs ?? DEFAULT_SETTLE_MS)) return;
      await this.trigger(false);
    } finally {
      this.ticking = false;
    }
  }

  private trigger(manual: boolean, request: ExportRequest = {}): Promise<JlcSnapshotOutcome> {
    if (this.inFlight) return this.inFlight;
    const run = this.runExport(manual, request).finally(() => {
      this.inFlight = undefined;
    });
    this.inFlight = run;
    return run;
  }

  /** Takes a snapshot now (the "back up now" button). A running editor gives EDITOR_RUNNING. */
  snapshotNow(): Promise<JlcSnapshotOutcome> {
    return this.trigger(true);
  }

  /** The daily backup: exports the saved project even while the user's editor is open. */
  scheduledSnapshot(): Promise<JlcSnapshotOutcome> {
    return this.trigger(false, { allowOpenEditor: true });
  }

  private fail(error: JlcError, manual: boolean): JlcSnapshotOutcome {
    this.lastError = error;
    if (error.code === 'EDITOR_RUNNING') {
      // Not a failure of the project: wait for the editor to close.
      this.pending = true;
      this.lastError = undefined;
      this.setState('open');
      if (!manual) return { status: 'error', error };
    } else {
      this.setState('error');
    }
    this.callbacks.onError?.(error, this.name);
    return { status: 'error', error };
  }

  private async runExport(manual: boolean, request: ExportRequest): Promise<JlcSnapshotOutcome> {
    this.pending = false;
    this.setState('exporting');
    const exported = await this.exportFn(this.file, request);
    if (!exported.ok) return this.fail(exported.error, manual);
    const netlists = exported.value;
    const results: { path: string; result: AddVersionResult }[] = [];
    try {
      for (const n of netlists) {
        const path = schematicSourcePath(this.file, n.schematic, netlists.length);
        results.push({ path, result: await this.sink(path, n.text) });
      }
    } catch (e) {
      return this.fail({ code: 'EXPORT_FAILED', message: 'The snapshot could not be saved', detail: e instanceof Error ? e.message : String(e) }, manual);
    }
    this.lastError = undefined;
    this.setState('closed');
    let created: SnapshotMeta | undefined;
    let parseError = false;
    let duplicate: SnapshotMeta | undefined;
    for (const { path, result } of results) {
      if (result.status === 'created') {
        created ??= result.meta;
        this.callbacks.onVersion?.(result.meta, result.warnings);
      } else if (result.status === 'duplicate') {
        duplicate ??= result.meta;
        this.callbacks.onSkipped?.({ filePath: path, reason: 'duplicate', meta: result.meta });
      } else {
        parseError = true;
        this.callbacks.onSkipped?.({ filePath: path, reason: 'parse-error' });
      }
    }
    if (created) return { status: 'created', meta: created };
    if (parseError) return { status: 'parse-error' };
    return { status: 'duplicate', ...(duplicate ? { meta: duplicate } : {}) };
  }

  /** Stops watching and the timer and waits for a running export. Safe to call more than once. */
  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    if (this.pollTimer) clearInterval(this.pollTimer);
    const w = this.watcher;
    this.watcher = undefined;
    try {
      if (w) await w.close();
    } finally {
      await this.inFlight?.catch(() => undefined);
    }
  }
}