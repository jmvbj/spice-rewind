// Types-only contract for `window.spiceRewind` (exposed by preload.ts via contextBridge).
// The renderer may `import type` from here; nothing in this file exists at runtime.
import type { DiffMode, EngineError, Warning } from '../core/index';
import type { KicadError } from '../node/kicadCli';
import type { KicadProjectInfo } from '../node/kicadProject';
import type { JlcError } from '../node/jlcCli';
import type { JlcProjectInfo } from '../node/jlcProject';
import type { ProjectInfo, Snapshot, SnapshotMeta } from '../node/snapshotStore';
import type { ProcessResultValue } from '../node/worker';

export type { DiffMode, EngineError, Warning, Snapshot, SnapshotMeta, ProjectInfo, ProcessResultValue, KicadError, KicadProjectInfo, JlcError, JlcProjectInfo };

/** What the app knows about KiCad: the kicad-cli it will use (or why it cannot), and the KiCad projects it follows. */
export interface KicadStatus {
  cli: { path: string; version: string; source: 'setting' | 'path' | 'installed' } | null;
  /** Why no kicad-cli can be used; null when one works. */
  error: KicadError | null;
  /** The path chosen by the user, if any. */
  savedPath: string | null;
  projects: KicadProjectInfo[];
}

export interface KicadBackupResult {
  project: string;
  status: 'created' | 'duplicate' | 'parse-error' | 'error';
  error?: KicadError;
}

/** What the app knows about JLC EDA: the client it will drive (or why it cannot), and the projects it follows. */
export interface JlcStatus {
  cli: { path: string; version: string; source: 'setting' | 'path' | 'registry' | 'folder' } | null;
  /** Why no client can be used; null when one works. */
  error: JlcError | null;
  /** The path chosen by the user, if any. */
  savedPath: string | null;
  projects: JlcProjectInfo[];
}

export interface JlcBackupResult {
  project: string;
  status: 'created' | 'duplicate' | 'parse-error' | 'error';
  error?: JlcError;
}

/** Every IPC call resolves to this envelope instead of rejecting, so errors keep their message. */
export type IpcResult<T> = { ok: true; value: T } | { ok: false; error: string };

export interface DesktopSettings {
  /** Watched folders, restored when the app starts. */
  folders: string[];
  /** kicad-cli.exe chosen by the user; null = look for it automatically. */
  kicadCliPath: string | null;
  /** lceda-pro.exe or easyeda-pro.exe chosen by the user; null = look for it automatically. */
  jlcCliPath: string | null;
  reducedEffects: boolean;
  /** UI language; invalid persisted values fall back to 'en'. */
  language: 'en' | 'zh';
  /** Play the new-version beep (renderer side). Default true. */
  sound: boolean;
  /** Start the app hidden at Windows login. Read from Windows on every getSettings (packaged app only). */
  openAtLogin: boolean;
  /** Closing the window hides it to the tray and keeps watching. Default true. */
  closeToTray: boolean;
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
  /** Saved folders that cannot be watched right now (moved, deleted, drive missing); they can be removed. */
  unavailable: string[];
  /** The directory of the snapshot store shared by all watched folders. */
  storeDir: string;
  versions: SnapshotMeta[];
  projects: ProjectInfo[];
  /** KiCad projects found in the watched folders. */
  kicadProjects: KicadProjectInfo[];
  /** JLC EDA projects found in the watched folders. */
  jlcProjects: JlcProjectInfo[];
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
  /** The state of a KiCad project changed (open, closed, exporting, error). */
  | { type: 'kicad-state'; projects: KicadProjectInfo[] }
  /** A KiCad export failed; reported once per trigger. */
  | { type: 'kicad-error'; project: string; error: KicadError }
  /** The state of a JLC EDA project changed (open in the editor, closed, exporting, error). */
  | { type: 'jlc-state'; projects: JlcProjectInfo[] }
  /** A JLC EDA export failed; reported once per attempt. */
  | { type: 'jlc-error'; project: string; error: JlcError }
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
  getKicadStatus(): Promise<IpcResult<KicadStatus>>;
  /** Opens a file picker for kicad-cli.exe; the choice is kept only when it works. */
  chooseKicadCli(): Promise<IpcResult<KicadStatus>>;
  /** Forgets the chosen path and looks for kicad-cli automatically again. */
  clearKicadCliPath(): Promise<IpcResult<KicadStatus>>;
  /** Checks kicad-cli again (after installing KiCad, for example). */
  recheckKicad(): Promise<IpcResult<KicadStatus>>;
  /** Exports every KiCad project now and adds a version where the design changed. */
  backupKicadNow(): Promise<IpcResult<KicadBackupResult[]>>;
  getJlcStatus(): Promise<IpcResult<JlcStatus>>;
  /** Opens a file picker for lceda-pro.exe / easyeda-pro.exe; the choice is kept only when it works. */
  chooseJlcCli(): Promise<IpcResult<JlcStatus>>;
  /** Forgets the chosen path and looks for the client automatically again. */
  clearJlcCliPath(): Promise<IpcResult<JlcStatus>>;
  /** Checks the client again (after installing it, for example). */
  recheckJlc(): Promise<IpcResult<JlcStatus>>;
  /** Exports every JLC EDA project now and adds a version where the design changed. */
  backupJlcNow(): Promise<IpcResult<JlcBackupResult[]>>;
  /** How many versions saved before the local date `day` (YYYY-MM-DD) a cleanup would delete. */
  previewPrune(day: string): Promise<IpcResult<{ count: number }>>;
  /** Deletes the versions saved before `day`, keeping the newest version of every project. */
  pruneSnapshots(day: string): Promise<IpcResult<{ removed: number; failedFiles: number }>>;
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
