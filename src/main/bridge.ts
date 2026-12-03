// Types-only contract for `window.spiceRewind` (exposed by preload.ts via contextBridge).
// The renderer may `import type` from here; nothing in this file exists at runtime.
import type { DiffMode, EngineError, Warning } from '../core/index';
import type { Snapshot, SnapshotMeta } from '../node/snapshotStore';
import type { ProcessResultValue } from '../node/worker';

export type { DiffMode, EngineError, Warning, Snapshot, SnapshotMeta, ProcessResultValue };

/** Every IPC call resolves to this envelope instead of rejecting, so errors keep their message. */
export type IpcResult<T> = { ok: true; value: T } | { ok: false; error: string };

export interface DesktopSettings {
  /** Last watched folder; null when none was chosen yet. */
  folder: string | null;
  reducedEffects: boolean;
  /** UI language; invalid persisted values fall back to 'en'. */
  language: 'en' | 'zh';
  /** Play the new-version beep (renderer side). Default true. */
  sound: boolean;
}

export interface WatchStarted {
  folder: string;
  versions: SnapshotMeta[];
  /** Store warnings, e.g. corrupt snapshot files that were skipped (Requirement 15.3). */
  warnings: Warning[];
}

export interface ProcessPairRequest {
  /** Earlier snapshot; null renders the new snapshot alone (no diff). */
  oldSeq: number | null;
  newSeq: number;
  diffMode: DiffMode;
  changedNetsOnly: boolean;
  buildAiPack?: boolean;
}

export interface ProcessPairResult extends ProcessResultValue {
  oldMeta: SnapshotMeta | null;
  newMeta: SnapshotMeta;
}

export type ExportReportResult = { cancelled: true } | { cancelled: false; path: string };

export type WatchEvent =
  | { type: 'ready'; folder: string }
  | { type: 'version'; meta: SnapshotMeta; warnings: Warning[] }
  | { type: 'skipped'; filePath: string; reason: 'duplicate' | 'parse-error'; meta?: SnapshotMeta; error?: EngineError }
  | { type: 'error'; message: string; filePath?: string }
  /** Notification text to show in-window because the OS notification was unavailable or rejected. */
  | { type: 'notice'; text: string };

export interface SpiceRewindApi {
  /** Opens a native folder picker; value is null when cancelled. */
  chooseFolder(): Promise<IpcResult<string | null>>;
  getSettings(): Promise<IpcResult<DesktopSettings>>;
  setSettings(patch: Partial<DesktopSettings>): Promise<IpcResult<DesktopSettings>>;
  /** Stops any current watcher, starts watching `folder` and persists it as the last folder. */
  startWatching(folder: string): Promise<IpcResult<WatchStarted>>;
  stopWatching(): Promise<IpcResult<null>>;
  listVersions(): Promise<IpcResult<SnapshotMeta[]>>;
  getVersion(seq: number): Promise<IpcResult<Snapshot | null>>;
  processPair(req: ProcessPairRequest): Promise<IpcResult<ProcessPairResult>>;
  /**
   * Asks for a save path (default: `suggestedName` in the watched folder) and writes `markdown` there.
   * Errors carry the target path and the system message.
   */
  exportReport(markdown: string, suggestedName: string): Promise<IpcResult<ExportReportResult>>;
  /** Writes `text` to the system clipboard through the Electron main process. */
  copyText(text: string): Promise<IpcResult<null>>;
  /** Subscribes to watcher events; returns an unsubscribe function. */
  onEvent(listener: (event: WatchEvent) => void): () => void;
}

declare global {
  interface Window {
    /** Present only inside the desktop app. */
    spiceRewind?: SpiceRewindApi;
  }
}
