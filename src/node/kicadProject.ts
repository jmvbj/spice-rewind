// Follows one KiCad project folder and decides when to take a snapshot (Node-only).
//
// Triggers: the last lock file disappears (the project was closed), the app starts, no change for a while,
// or the user asks. KiCad leaves lock files behind after a crash, so a process check tells a stale lock
// from an open project. At most one export per project runs at a time.
import { watch as chokidarWatch } from 'chokidar';
import type { FSWatcher } from 'chokidar';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { runFile, systemTool } from './kicadCli';
import type { KicadError, KicadResult } from './kicadCli';
import type { AddVersionResult, SnapshotMeta } from './snapshotStore';
import type { Warning } from '../core/index';

export type KicadProjectState = 'open' | 'closed' | 'exporting' | 'error';
export type KicadTrigger = 'lock-closed' | 'startup' | 'idle' | 'manual' | 'stale-lock';

export const DEFAULT_IDLE_MS = 10 * 60 * 1000;
export const DEFAULT_LOCK_POLL_MS = 30 * 1000;
/**
 * kicad-cli itself creates and removes the project lock file while it exports. Lock events during an export
 * and for this long afterwards are ours, not the user's; the real locks are read from the folder afterwards.
 */
export const OWN_LOCK_GRACE_MS = 2000;

export interface KicadProjectInfo {
  /** Project name: the base name of the .kicad_pro file. */
  name: string;
  folder: string;
  /** Root schematic that is exported. */
  schematic: string;
  state: KicadProjectState;
  lastError?: KicadError;
}

export type ExportFn = (schematicPath: string) => Promise<KicadResult<string>>;
export type SinkFn = (schematicPath: string, netlistText: string) => Promise<AddVersionResult>;
export type RunningFn = () => Promise<boolean>;

export interface KicadSnapshotOutcome {
  status: 'created' | 'duplicate' | 'parse-error' | 'error';
  error?: KicadError;
  meta?: SnapshotMeta;
}

export interface KicadWatcherCallbacks {
  onState?: (info: KicadProjectInfo) => void;
  onVersion?: (meta: SnapshotMeta, warnings: Warning[]) => void;
  onSkipped?: (info: { filePath: string; reason: 'duplicate' | 'parse-error'; meta?: SnapshotMeta }) => void;
  /** An export failed (reported once per trigger, never retried in a loop). */
  onError?: (error: KicadError, project: string) => void;
}

export interface KicadWatcherOptions {
  idleMs?: number;
  lockPollMs?: number;
  ownLockGraceMs?: number;
  isKicadRunning?: RunningFn;
  usePolling?: boolean;
}

const LOCK_RE = /\.kicad_(?:sch|pcb|pro)\.lck$/i;
const SCHEMATIC_RE = /\.kicad_sch$/i;

export function isLockFile(filePath: string): boolean {
  return LOCK_RE.test(filePath);
}

/** KiCad temporary material that must not count as a design change. */
export function isKicadTemporary(filePath: string): boolean {
  return /(^|[\\/])_autosave-/i.test(filePath) || /-backups([\\/]|$)/i.test(filePath) || /fp-info-cache/i.test(filePath);
}

const KICAD_PROCESS_RE = /^(kicad|eeschema|pcbnew|kicad-cli)\.exe$/i;

/**
 * Whether a KiCad program is running. Unknown (not Windows, or the process list is unavailable) counts as
 * running, so a lock file is never taken for a stale one by mistake.
 */
export const isKicadRunningDefault: RunningFn = async () => {
  if (process.platform !== 'win32') return true;
  const r = await runFile(systemTool('tasklist.exe'), ['/FO', 'CSV', '/NH'], { timeoutMs: 10_000 });
  if (r.code !== 0) return true;
  return r.stdout.split(/\r?\n/).some((line) => {
    const name = /^"([^"]+)"/.exec(line)?.[1];
    // kicad-cli is what this app starts itself; it does not mean the user has the project open.
    return name !== undefined && KICAD_PROCESS_RE.test(name) && !/^kicad-cli\.exe$/i.test(name);
  });
};

export class KicadProjectWatcher {
  private watcher: FSWatcher | undefined;
  private readonly locks = new Set<string>();
  private dirty = false;
  private stopped = false;
  private ready = false;
  private idleTimer: NodeJS.Timeout | undefined;
  private pollTimer: NodeJS.Timeout | undefined;
  private inFlight: Promise<KicadSnapshotOutcome> | undefined;
  private rerun = false;
  private staleHandled = false;
  /** Until this time lock events come from our own kicad-cli run and are ignored. */
  private ignoreLocksUntil = 0;
  private resyncTimer: NodeJS.Timeout | undefined;
  private current: KicadProjectInfo;

  private constructor(
    readonly folder: string,
    readonly name: string,
    private readonly exportFn: ExportFn,
    private readonly sink: SinkFn,
    private readonly callbacks: KicadWatcherCallbacks,
    private readonly options: KicadWatcherOptions,
  ) {
    this.current = { name, folder, schematic: join(folder, `${name}.kicad_sch`), state: 'closed' };
  }

  /** Starts following the project `<folder>/<name>.kicad_pro`. Resolves once the first scan is done. */
  static async start(
    folder: string,
    name: string,
    exportFn: ExportFn,
    sink: SinkFn,
    callbacks: KicadWatcherCallbacks = {},
    options: KicadWatcherOptions = {},
  ): Promise<KicadProjectWatcher> {
    const w = new KicadProjectWatcher(folder, name, exportFn, sink, callbacks, options);
    await w.begin();
    return w;
  }

  get info(): KicadProjectInfo {
    return { ...this.current };
  }

  private setState(state: KicadProjectState, error?: KicadError): void {
    this.current = { ...this.current, state };
    if (error) this.current.lastError = error;
    else delete this.current.lastError;
    this.callbacks.onState?.(this.info);
  }

  private begin(): Promise<void> {
    return new Promise<void>((resolve) => {
      const w = chokidarWatch(this.folder, {
        ignoreInitial: false,
        depth: 3,
        usePolling: this.options.usePolling ?? false,
        ignored: (p: string) => isKicadTemporary(p) || /(^|[\\/])\.spicerewind([\\/]|$)/.test(p) || /(^|[\\/])\.git([\\/]|$)/.test(p),
      });
      this.watcher = w;
      const onAddOrChange = (p: string): void => {
        if (isLockFile(p) && this.ownLockEvent()) return;
        if (isLockFile(p)) {
          this.locks.add(p);
          this.staleHandled = false;
          if (this.ready && this.current.state !== 'exporting') this.setState('open');
        } else if (SCHEMATIC_RE.test(p) && this.ready) {
          this.dirty = true;
          this.armIdle();
        }
      };
      w.on('add', onAddOrChange);
      w.on('change', onAddOrChange);
      w.on('unlink', (p: string) => {
        if (!isLockFile(p) || this.ownLockEvent()) return;
        this.locks.delete(p);
        if (this.locks.size === 0 && this.ready) void this.trigger('lock-closed');
      });
      w.on('error', (e: unknown) => console.error(`kicadProject(${this.name}): ${e instanceof Error ? e.message : String(e)}`));
      w.on('ready', () => {
        this.ready = true;
        this.startPolling();
        void this.onFirstScan().finally(resolve);
      });
    });
  }

  /** True while our own export runs, and shortly after it, when lock files appear and disappear because of kicad-cli. */
  private ownLockEvent(): boolean {
    return this.inFlight !== undefined || Date.now() < this.ignoreLocksUntil;
  }

  /** Reads the lock files that really exist now (after our export, whose own lock events were ignored). */
  private async resyncLocks(): Promise<void> {
    if (this.stopped) return;
    let names: string[];
    try {
      names = await readdir(this.folder);
    } catch (e) {
      console.error(`kicadProject(${this.name}): cannot list the folder: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    const hadLocks = this.locks.size > 0;
    this.locks.clear();
    for (const n of names) if (isLockFile(n)) this.locks.add(join(this.folder, n));
    if (this.stopped || this.inFlight) return;
    if (this.locks.size > 0 && !hadLocks) {
      // The user opened the project while we exported.
      this.staleHandled = false;
      this.setState('open');
    } else if (this.locks.size === 0 && this.current.state === 'open') {
      this.setState('closed');
    }
  }

  /** After the first scan: export when the project is closed, or when its locks are stale. */
  private async onFirstScan(): Promise<void> {
    if (this.stopped) return;
    if (this.locks.size === 0) {
      await this.trigger('startup');
      return;
    }
    if (await this.locksAreStale()) {
      this.staleHandled = true;
      await this.trigger('stale-lock');
    } else {
      this.setState('open');
    }
  }

  private async locksAreStale(): Promise<boolean> {
    const running = this.options.isKicadRunning ?? isKicadRunningDefault;
    try {
      return this.locks.size > 0 && !(await running());
    } catch (e) {
      console.error(`kicadProject(${this.name}): process check failed: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
  }

  /** Locks left behind by a crash never disappear; notice that KiCad is gone and treat the project as closed. */
  private startPolling(): void {
    const every = this.options.lockPollMs ?? DEFAULT_LOCK_POLL_MS;
    this.pollTimer = setInterval(() => {
      if (this.stopped || this.locks.size === 0 || this.staleHandled || this.inFlight) return;
      void this.locksAreStale().then((stale) => {
        if (stale && !this.stopped && !this.staleHandled) {
          this.staleHandled = true;
          void this.trigger('stale-lock');
        }
      });
    }, every);
    this.pollTimer.unref?.();
  }

  private armIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined;
      if (this.dirty && !this.stopped) void this.trigger('idle');
    }, this.options.idleMs ?? DEFAULT_IDLE_MS);
    this.idleTimer.unref?.();
  }

  /** Starts an export unless one is already running; a request made meanwhile is served by one more run afterwards. */
  private trigger(reason: KicadTrigger): Promise<KicadSnapshotOutcome> {
    void reason;
    if (this.inFlight) {
      this.rerun = true;
      return this.inFlight;
    }
    const run = this.runExport().finally(() => {
      this.inFlight = undefined;
      const grace = this.options.ownLockGraceMs ?? OWN_LOCK_GRACE_MS;
      this.ignoreLocksUntil = Date.now() + grace;
      if (this.resyncTimer) clearTimeout(this.resyncTimer);
      this.resyncTimer = setTimeout(() => {
        this.resyncTimer = undefined;
        void this.resyncLocks();
      }, grace + 50);
      this.resyncTimer.unref?.();
      if (this.rerun && !this.stopped) {
        this.rerun = false;
        void this.trigger('manual');
      }
    });
    this.inFlight = run;
    return run;
  }

  /** Takes a snapshot now (the "back up now" button). */
  snapshotNow(): Promise<KicadSnapshotOutcome> {
    return this.trigger('manual');
  }

  private async runExport(): Promise<KicadSnapshotOutcome> {
    this.dirty = false;
    this.setState('exporting');
    const exported = await this.exportFn(this.current.schematic);
    if (!exported.ok) {
      this.setState('error', exported.error);
      this.callbacks.onError?.(exported.error, this.name);
      return { status: 'error', error: exported.error };
    }
    let result: AddVersionResult;
    try {
      result = await this.sink(this.current.schematic, exported.value);
    } catch (e) {
      const error: KicadError = { code: 'EXPORT_FAILED', message: 'The snapshot could not be saved', detail: e instanceof Error ? e.message : String(e) };
      this.setState('error', error);
      this.callbacks.onError?.(error, this.name);
      return { status: 'error', error };
    }
    this.setState(this.locks.size > 0 && !this.staleHandled ? 'open' : 'closed');
    if (result.status === 'created') {
      this.callbacks.onVersion?.(result.meta, result.warnings);
      return { status: 'created', meta: result.meta };
    }
    if (result.status === 'duplicate') {
      this.callbacks.onSkipped?.({ filePath: this.current.schematic, reason: 'duplicate', meta: result.meta });
      return { status: 'duplicate', meta: result.meta };
    }
    this.callbacks.onSkipped?.({ filePath: this.current.schematic, reason: 'parse-error' });
    return { status: 'parse-error' };
  }

  /** Stops watching and timers and waits for a running export. Safe to call more than once. */
  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.resyncTimer) clearTimeout(this.resyncTimer);
    const w = this.watcher;
    this.watcher = undefined;
    try {
      if (w) await w.close();
    } finally {
      await this.inFlight?.catch(() => undefined);
    }
  }
}