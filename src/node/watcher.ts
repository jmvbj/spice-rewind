// Folder watcher: wraps chokidar, reads changed netlists with lock-retry, feeds the SnapshotStore.
import { readFile, stat } from 'node:fs/promises';
import { basename, extname, sep } from 'node:path';
import { watch as chokidarWatch } from 'chokidar';
import type { FSWatcher } from 'chokidar';
import { STORE_DIR_NAME, SnapshotStore } from './snapshotStore';
import type { AddVersionResult, SnapshotMeta } from './snapshotStore';
import type { EngineError, Warning } from '../core/index';

const NETLIST_EXTENSIONS = new Set(['.net', '.enet']);
const RETRYABLE_CODES = new Set(['EBUSY', 'EPERM', 'EACCES']);

export interface WatcherOptions {
  /** chokidar awaitWriteFinish stability threshold (ms). Default 500. */
  stabilityThresholdMs?: number;
  /** chokidar awaitWriteFinish poll interval (ms). Default 100. */
  pollIntervalMs?: number;
  /** Extra per-file debounce after chokidar reports an event (ms). Default 50. */
  debounceMs?: number;
  /** Read attempts for locked files. Default 5. */
  readRetries?: number;
  /** Delay between read attempts (ms). Default 200. */
  readRetryDelayMs?: number;
  /** Use polling instead of native events. Default false. */
  usePolling?: boolean;
}

export interface WatcherCallbacks {
  /** A new snapshot was created. */
  onVersion?: (meta: SnapshotMeta, warnings: Warning[]) => void;
  /** The file was not snapshotted (hash-equal duplicate or parse error). */
  onSkipped?: (info: { filePath: string; reason: 'duplicate' | 'parse-error'; meta?: SnapshotMeta; error?: EngineError }) => void;
  /** Read, store-write or watcher failure. */
  onError?: (error: Error, filePath?: string) => void;
  /** Initial scan done and watcher is live. */
  onReady?: () => void;
}

export function isNetlistFile(filePath: string): boolean {
  return NETLIST_EXTENSIONS.has(extname(filePath).toLowerCase());
}

export function isInsideStore(filePath: string): boolean {
  return filePath.split(/[\\/]/).includes(STORE_DIR_NAME) || filePath.includes(`${sep}${STORE_DIR_NAME}${sep}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Reads a file as UTF-8, retrying on EBUSY/EPERM/EACCES. Throws the last error when retries are exhausted. */
export async function readWithRetry(filePath: string, retries = 5, delayMs = 200): Promise<string> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await readFile(filePath, 'utf8');
    } catch (e) {
      lastErr = e;
      const code = (e as NodeJS.ErrnoException)?.code;
      if (!code || !RETRYABLE_CODES.has(code) || attempt === retries) break;
      await sleep(delayMs);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export class FolderWatcher {
  private watcher: FSWatcher | undefined;
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private queue: Promise<void> = Promise.resolve();
  private stopped = false;
  /** Files whose last change is older than this existed before watching started (initial scan). */
  private readonly startedAt = Date.now();
  /**
   * Files found during the initial scan are collected and then processed oldest first (by modification time),
   * so versions of a folder that already holds several exports follow the order in which they were saved.
   */
  private settled = false;
  private readonly pendingInitial = new Set<string>();
  private flushTimer: NodeJS.Timeout | undefined;

  constructor(
    readonly folder: string,
    readonly store: SnapshotStore,
    private readonly callbacks: WatcherCallbacks = {},
    private readonly options: WatcherOptions = {},
  ) {}

  /** Opens the store kept inside `folder` and starts watching. Resolves once the initial scan is complete. */
  static async start(folder: string, callbacks: WatcherCallbacks = {}, options: WatcherOptions = {}): Promise<FolderWatcher> {
    return FolderWatcher.startWith(folder, await SnapshotStore.open(folder), callbacks, options);
  }

  /**
   * Starts watching `folder` and writes into an existing store, which several watchers may share
   * (the store serializes the writes). Resolves once the initial scan is complete.
   */
  static async startWith(
    folder: string,
    store: SnapshotStore,
    callbacks: WatcherCallbacks = {},
    options: WatcherOptions = {},
  ): Promise<FolderWatcher> {
    const fw = new FolderWatcher(folder, store, callbacks, options);
    await fw.begin();
    return fw;
  }

  private begin(): Promise<void> {
    return new Promise<void>((resolve) => {
      const w = chokidarWatch(this.folder, {
        ignoreInitial: false,
        usePolling: this.options.usePolling ?? false,
        ignored: (p: string) => isInsideStore(p),
        awaitWriteFinish: {
          stabilityThreshold: this.options.stabilityThresholdMs ?? 500,
          pollInterval: this.options.pollIntervalMs ?? 100,
        },
      });
      this.watcher = w;
      w.on('add', (p: string) => this.schedule(p));
      w.on('change', (p: string) => this.schedule(p));
      w.on('error', (e: unknown) => {
        const err = e instanceof Error ? e : new Error(String(e));
        console.error(`watcher: ${err.message}`);
        this.callbacks.onError?.(err);
      });
      w.on('ready', () => {
        this.armFlush();
        this.callbacks.onReady?.();
        resolve();
      });
    });
  }

  private schedule(filePath: string): void {
    if (this.stopped || !isNetlistFile(filePath) || isInsideStore(filePath)) return;
    const prev = this.timers.get(filePath);
    if (prev) clearTimeout(prev);
    const t = setTimeout(() => {
      this.timers.delete(filePath);
      if (!this.settled) {
        this.pendingInitial.add(filePath);
        this.armFlush();
        return;
      }
      this.queue = this.queue.then(() => this.process(filePath));
    }, this.options.debounceMs ?? 50);
    this.timers.set(filePath, t);
  }

  /** (Re)starts the timer that ends the initial scan once no more files are being discovered. */
  private armFlush(): void {
    if (this.settled || this.stopped) return;
    if (this.flushTimer) clearTimeout(this.flushTimer);
    const grace =
      (this.options.stabilityThresholdMs ?? 500) + (this.options.pollIntervalMs ?? 100) + (this.options.debounceMs ?? 50) + 100;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined;
      this.flushInitial();
    }, grace);
  }

  private flushInitial(): void {
    if (this.settled || this.stopped) return;
    this.settled = true;
    const files = [...this.pendingInitial];
    this.pendingInitial.clear();
    this.queue = this.queue.then(async () => {
      const dated: { filePath: string; mtime: number }[] = [];
      for (const filePath of files) {
        try {
          dated.push({ filePath, mtime: (await stat(filePath)).mtimeMs });
        } catch (e) {
          // The file vanished between discovery and processing; process() reports the read error.
          console.warn(`watcher: cannot stat ${basename(filePath)}: ${e instanceof Error ? e.message : String(e)}`);
          dated.push({ filePath, mtime: Number.POSITIVE_INFINITY });
        }
      }
      dated.sort((a, b) => a.mtime - b.mtime || (a.filePath < b.filePath ? -1 : a.filePath > b.filePath ? 1 : 0));
      for (const d of dated) await this.process(d.filePath);
    });
  }

  private async process(filePath: string): Promise<void> {
    if (this.stopped) return;
    try {
      const text = await readWithRetry(filePath, this.options.readRetries ?? 5, this.options.readRetryDelayMs ?? 200);
      if (this.stopped) return;
      // Files that were already there and unchanged are matched against ALL stored versions, so restarting
      // the watcher on a folder with several netlists does not create duplicate versions.
      const initialScan = await SnapshotStore.isOlderThan(filePath, this.startedAt);
      const result: AddVersionResult = await this.store.addVersion(filePath, text, { initialScan });
      if (this.stopped) return;
      if (result.status === 'created') this.callbacks.onVersion?.(result.meta, result.warnings);
      else if (result.status === 'duplicate') this.callbacks.onSkipped?.({ filePath, reason: 'duplicate', meta: result.meta });
      else this.callbacks.onSkipped?.({ filePath, reason: 'parse-error', error: result.error });
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      console.error(`watcher: failed to process ${basename(filePath)}: ${err.message}`);
      if (!this.stopped) this.callbacks.onError?.(err, filePath);
    }
  }

  /** Closes chokidar, clears pending timers and drains in-flight work. Idempotent. */
  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    this.pendingInitial.clear();
    const w = this.watcher;
    this.watcher = undefined;
    try {
      if (w) await w.close();
    } finally {
      await this.queue;
    }
  }
}
