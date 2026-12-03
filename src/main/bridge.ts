// Types-only contract for `window.spiceRewind` (exposed by preload.ts via contextBridge).
// The renderer may `import type` from here; nothing in this file exists at runtime.
import type { DiffMode, EngineError, Warning } from '../core/index';
import type { ProjectInfo, Snapshot, SnapshotMeta } from '../node/snapshotStore';
import type { ProcessResultValue } from '../node/worker';

export type { DiffMode, EngineError, Warning, Snapshot, SnapshotMeta, ProjectInfo, ProcessResultValue };

/** Every IPC call resolves to this envelope instead of rejecting, so errors keep their message. */
export type IpcResult<T> = { ok: true; value: T } | { ok: false; error: string };

export interface DesktopSettings {
  /** Watched folders, restored when the app starts. */
  folders: string[];
  reducedEffects: boolean;
  /** UI language; invalid persisted values fall back to 'en'. */
  language: 'en' | 'zh';
  /** Play the new-version beep (renderer side). Default true. */
  sound: boolean;
}

/** AI connection as seen by the renderer. The API key itself never crosses the IPC boundary. */
export interface AiConfigView {
  /** Selected provider preset id (see src/core/aiPresets.ts). */
  provider: string;
  /** User-supplied URL, only used when provider is "custom". */
  customBaseUrl: string;
  /** Effective URL and model for the selected provider. */
  baseUrl: string;
  model: string;
  /** Whether a key is stored for the selected provider. */
  keySet: boolean;
  /** False when the OS cannot encrypt the key; saving a key will fail. */
  encryptionAvailable: boolean;
}

/**
 * `provider` defaults to the current one. `apiKey` applies to that provider:
 * a string stores a new key, null removes it, undefined leaves it unchanged.
 */
export interface AiConfigPatch {
  provider?: string;
  customBaseUrl?: string;
  model?: string;
  apiKey?: string | null;
}
/** Everything the UI shows about watching: which folders, where the shared store is, and what it holds. */
export interface WatchState {
  /** Folders being watched now. */
  folders: string[];
  /** The directory of the snapshot store shared by all watched folders. */
  storeDir: string;
  versions: SnapshotMeta[];
  projects: ProjectInfo[];
  /** Store warnings (corrupt snapshot files that were skipped) and folders that could not be watched. */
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
  /** Starts watching `folder` in addition to the folders already watched, and remembers it. */
  addFolder(folder: string): Promise<IpcResult<WatchState>>;
  /** Stops watching `folder` and forgets it; its snapshots stay in the store. */
  removeFolder(folder: string): Promise<IpcResult<WatchState>>;
  /** Starts the folders saved in the settings (those that exist). Safe to call repeatedly. */
  resumeWatching(): Promise<IpcResult<WatchState>>;
  /** Sets (or, with an empty text, clears) the remark of a version. */
  setVersionNote(seq: number, note: string): Promise<IpcResult<SnapshotMeta>>;
  listVersions(): Promise<IpcResult<SnapshotMeta[]>>;
  listProjects(): Promise<IpcResult<ProjectInfo[]>>;
  /** An empty name restores the automatic name. */
  renameProject(projectId: string, name: string): Promise<IpcResult<ProjectInfo>>;
  /** Moves every version of `fromId` into `intoId`. */
  mergeProjects(fromId: string, intoId: string): Promise<IpcResult<ProjectInfo>>;
  /** Moves one version into a new project of its own. */
  splitVersion(seq: number): Promise<IpcResult<ProjectInfo>>;
  getVersion(seq: number): Promise<IpcResult<Snapshot | null>>;
  processPair(req: ProcessPairRequest): Promise<IpcResult<ProcessPairResult>>;
  /**
   * Asks for a save path (default: `suggestedName` in the watched folder) and writes `markdown` there.
   * Errors carry the target path and the system message.
   */
  exportReport(markdown: string, suggestedName: string): Promise<IpcResult<ExportReportResult>>;
  /** Writes `text` to the system clipboard through the Electron main process. */
  copyText(text: string): Promise<IpcResult<null>>;
  getAiConfig(): Promise<IpcResult<AiConfigView>>;
  setAiConfig(patch: AiConfigPatch): Promise<IpcResult<AiConfigView>>;
  /** Sends the review pack to the configured model (main process does the request). Value is the model's answer. */
  aiReview(pack: string, lang: 'en' | 'zh'): Promise<IpcResult<string>>;
  /** Recolors the native caption-button overlay and window background (#rrggbb values). */
  setTitleBarColors(background: string, foreground: string): Promise<IpcResult<null>>;
  /** Subscribes to watcher events; returns an unsubscribe function. */
  onEvent(listener: (event: WatchEvent) => void): () => void;
}

declare global {
  interface Window {
    /** Present only inside the desktop app. */
    spiceRewind?: SpiceRewindApi;
  }
}
