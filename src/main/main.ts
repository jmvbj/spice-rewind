// Electron main process: window, IPC, folder watchers, snapshot store, worker thread, graceful quit.
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, safeStorage, Tray } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FolderWatcher } from '../node/watcher';
import { SnapshotStore } from '../node/snapshotStore';
import { WorkerClient } from '../node/workerClient';
import { reviewWithAi } from '../node/aiClient';
import { CUSTOM_PROVIDER, isProviderId } from '../core/aiPresets';
import {
  clearApiKey,
  DEFAULT_AI_SETTINGS,
  hasApiKey,
  loadAiSettings,
  loadApiKey,
  resolveAiConfig,
  saveAiSettings,
  saveApiKey,
} from './aiConfig';
import type { AiSettings, KeyCipher } from './aiConfig';
import type {
  AiConfigPatch,
  AiConfigView,
  DesktopSettings,
  ExportReportResult,
  IpcResult,
  ProcessPairRequest,
  ProcessPairResult,
  Snapshot,
  SnapshotMeta,
  WatchEvent,
  Warning,
  WatchState,
  KicadBackupResult,
  KicadError,
  KicadStatus,
  JlcBackupResult,
  JlcError,
  JlcStatus,
} from './bridge';
import { IPC, MAX_IPC_TEXT } from './channels';
import { DEFAULT_SETTINGS, loadSettings, MAX_FOLDERS, sanitizeSettings, saveSettings } from './settings';
import { buildVersionNotice, showSystemNotification } from './notify';
import { checkKicadCli, exportKicadNetlist, findKicadCli } from '../node/kicadCli';
import type { FoundCli, KicadCliInfo, KicadResult } from '../node/kicadCli';
import { KicadProjectWatcher } from '../node/kicadProject';
import type { ExportFn, KicadProjectInfo } from '../node/kicadProject';
import { checkJlcCli, exportJlcNetlist, findJlcCli } from '../node/jlcCli';
import { registryInstallDirs } from '../node/installLocations';
import { isDailyDue, localDayKey } from '../node/dailySchedule';
import type { FoundJlcCli, JlcCliInfo, JlcResult } from '../node/jlcCli';
import { JlcProjectWatcher, findJlcProjects } from '../node/jlcProject';
import type { ExportFn as JlcExportFn, JlcProjectInfo } from '../node/jlcProject';

const HERE = dirname(fileURLToPath(import.meta.url));
const PRELOAD = join(HERE, 'preload.cjs');
// worker_threads cannot reliably load scripts from inside app.asar; electron-builder unpacks them (asarUnpack).
const WORKER = app.isPackaged
  ? join(HERE, 'worker.js').replace(`app.asar${sep}`, `app.asar.unpacked${sep}`)
  : join(HERE, 'worker.js');
const RENDERER_HTML = join(HERE, '..', 'web', 'index.html');
// Packaged: resources/icon.* (extraResources in electron-builder.yml), a plain file outside app.asar.
// Development: build/icon.* (dist/main -> ../../build).
const ICON_DIR = app.isPackaged ? process.resourcesPath : join(HERE, '..', '..', 'build');
const WINDOW_ICON = join(ICON_DIR, 'icon.png');
/** Windows picks the right size from the .ico for the tray (16 px at 100 %, 20 or 24 px when scaled). */
const TRAY_ICON = join(ICON_DIR, process.platform === 'win32' ? 'icon.ico' : 'icon.png');

/** The app icon; falls back to the icon embedded in the exe, so Electron's default icon is never shown. */
async function appIcon(file: string, size?: number): Promise<Electron.NativeImage> {
  let img = nativeImage.createFromPath(file);
  if (img.isEmpty()) {
    console.error(`[main] icon ${file} could not be loaded; using the icon of the exe`);
    try {
      img = await app.getFileIcon(process.execPath, { size: 'normal' });
    } catch (e) {
      console.error('[main] cannot read the icon of the exe:', e);
    }
  }
  return size && !img.isEmpty() && process.platform !== 'win32' ? img.resize({ width: size, height: size }) : img;
}

/** Must equal the renderer header height (.crt.desktop .app-header in crt.css). */
const TITLE_BAR_HEIGHT = 36;

let win: BrowserWindow | null = null;
/** One watcher per watched folder; all of them write into the same snapshot store. */
const watchers = new Map<string, { folder: string; fw: FolderWatcher }>();
let store: SnapshotStore | null = null;
let storeDir = '';
/** KiCad projects found in the watched folders, by folder. */
const kicadWatchers = new Map<string, KicadProjectWatcher[]>();
/** The kicad-cli that was found and checked; null until then, and again after a failure. */
let kicadCli: (KicadCliInfo & { source: FoundCli['source'] }) | null = null;
let kicadCliError: KicadError | null = null;
/** JLC EDA projects found in the watched folders, by folder. */
const jlcWatchers = new Map<string, JlcProjectWatcher[]>();
/** The JLC EDA client that was found and checked; null until then, and again after a failure. */
let jlcCli: (JlcCliInfo & { source: FoundJlcCli['source'] }) | null = null;
let jlcCliError: JlcError | null = null;
let worker: WorkerClient | null = null;
let settings: DesktopSettings = { ...DEFAULT_SETTINGS };
let settingsFile = '';
let aiConfigFile = '';
let aiSettings: AiSettings = { ...DEFAULT_AI_SETTINGS };
// Electron safeStorage (Windows DPAPI); the key is only ever decrypted inside the main process.
const keyCipher: KeyCipher = {
  isAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
  encrypt: (plain) => safeStorage.encryptStringAsync(plain),
  decrypt: async (data) => {
    const r = await safeStorage.decryptStringAsync(data);
    if (r.shouldReEncrypt) console.warn('[main] the OS key protecting the stored AI key changed; saving the key again refreshes it');
    return r.result;
  },
};
let cleanedUp = false;
/** True once the user really wants to quit (tray menu, or closing with "keep running in the tray" off). */
let quitting = false;
let tray: Tray | null = null;
/** The "still running in the tray" notification is shown once per session. */
let trayHintShown = false;
let dailyTimer: NodeJS.Timeout | null = null;
/** Local day of the last daily JLC EDA backup. */
let lastDailyDay: string | null = null;
/** Started by the Windows login item: watch without showing the window. */
const START_HIDDEN = process.argv.includes('--hidden');
/** Only one instance may watch and write the store; a second start shows the first one's window. */
const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();
let cleanupPromise: Promise<void> | null = null;

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function send(event: WatchEvent): void {
  if (win && !win.isDestroyed()) win.webContents.send(IPC.event, event);
}

function getWorker(): WorkerClient {
  if (!worker) worker = new WorkerClient({ workerScript: WORKER, timeoutMs: 15_000 });
  return worker;
}

/** Wraps an IPC handler: checks the sender, logs failures and returns them as data. */
function handle<A extends unknown[], T>(channel: string, fn: (...args: A) => Promise<T>): void {
  ipcMain.handle(channel, async (event: IpcMainInvokeEvent, ...args: unknown[]): Promise<IpcResult<T>> => {
    if (!win || event.sender !== win.webContents) {
      return { ok: false, error: 'IPC call from an unknown sender was rejected' };
    }
    try {
      return { ok: true, value: await fn(...(args as A)) };
    } catch (e) {
      console.error(`[main] ${channel} failed:`, e);
      return { ok: false, error: errMsg(e) };
    }
  });
}

/** The snapshot store shared by all watched folders (opened on first use). */
async function ensureStore(): Promise<SnapshotStore> {
  if (!store) store = await SnapshotStore.openAt(storeDir);
  return store;
}

function asProjectId(v: unknown, name: string): string {
  if (typeof v !== 'string' || v === '') throw new Error(`${name} must be a project id`);
  return v;
}

function metaOf(s: Snapshot): SnapshotMeta {
  return {
    seq: s.seq,
    timestamp: s.timestamp,
    sourceName: s.sourceName,
    hash: s.hash,
    componentCount: s.componentCount,
    netCount: s.netCount,
    projectId: s.projectId,
    rev: s.rev,
    ...(s.sourceDir !== undefined ? { sourceDir: s.sourceDir } : {}),
    ...(s.note !== undefined ? { note: s.note } : {}),
  };
}

/** Local midnight at the start of a `YYYY-MM-DD` day, in milliseconds. */
function dayStartMs(v: unknown): number {
  const m = typeof v === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null;
  if (!m) throw new Error('day must be a date like 2026-12-01');
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime()) || d.getDate() !== Number(m[3])) throw new Error(`Not a valid date: ${v}`);
  return d.getTime();
}

function asSeq(v: unknown, name: string): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0) throw new Error(`${name} must be a positive integer`);
  return v;
}

/** Same folder, however it is written (case and trailing separators do not matter on Windows). */
function folderKey(p: string): string {
  const r = resolve(p);
  return process.platform === 'win32' ? r.toLowerCase() : r;
}

function focusWindow(): void {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** Shows the OS notification for a new snapshot; falls back to an in-window notice. */
async function notifyVersion(s: SnapshotStore, meta: SnapshotMeta): Promise<void> {
  try {
    const text = await buildVersionNotice(s, meta, settings.language);
    showSystemNotification(text, focusWindow, () => send({ type: 'notice', text: `${text.title}: ${text.body}` }), WINDOW_ICON);
  } catch (e) {
    console.error('[main] new-version notification failed:', e);
    send({
      type: 'notice',
      text:
        settings.language === 'zh'
          ? `SPICE Rewind \u2014 \u7b2c ${meta.rev} \u7248\uff1a${meta.sourceName}`
          : `SPICE Rewind \u2014 version #${meta.rev}: ${meta.sourceName}`,
    });
  }
}

/** Starts watching one folder (no-op when it is already watched). Throws when it cannot be watched. */
async function startFolder(folder: string, s: SnapshotStore): Promise<void> {
  const key = folderKey(folder);
  if (watchers.has(key)) return;
  const info = await stat(folder);
  if (!info.isDirectory()) throw new Error(`Not a folder: ${folder}`);
  const fw = await FolderWatcher.startWith(folder, s, {
    onVersion: (meta, warnings) => {
      send({ type: 'version', meta, warnings });
      void notifyVersion(s, meta);
    },
    onSkipped: (skipped) => send({ type: 'skipped', ...skipped }),
    onError: (err, filePath) => {
      console.error(`[main] watcher error${filePath ? ` (${filePath})` : ''}: ${err.message}`);
      send({ type: 'error', message: err.message, filePath });
    },
    onReady: () => send({ type: 'ready', folder }),
  });
  watchers.set(key, { folder, fw });
  await startKicadProjects(folder, s);
  await startJlcProjects(folder, s);
}

// ---- KiCad -------------------------------------------------------------------------------------------------

function kicadInfos(): KicadProjectInfo[] {
  return [...kicadWatchers.values()].flat().map((w) => w.info);
}

function sendKicadState(): void {
  send({ type: 'kicad-state', projects: kicadInfos() });
}

/** Finds and checks kicad-cli (cached after success). A failure is remembered for the status but not cached. */
async function resolveKicadCli(force = false): Promise<KicadResult<KicadCliInfo & { source: FoundCli['source'] }>> {
  if (!force && kicadCli) return { ok: true, value: kicadCli };
  const found = findKicadCli({ savedPath: settings.kicadCliPath, installDirs: await registryInstallDirs() });
  if (!found) {
    kicadCli = null;
    kicadCliError = {
      code: 'NOT_FOUND',
      message: 'kicad-cli was not found. Install KiCad 7 or newer, or choose kicad-cli.exe in the settings.',
    };
    return { ok: false, error: kicadCliError };
  }
  const checked = await checkKicadCli(found.path);
  if (!checked.ok) {
    kicadCli = null;
    kicadCliError = checked.error;
    return checked;
  }
  kicadCli = { ...checked.value, source: found.source };
  kicadCliError = null;
  return { ok: true, value: kicadCli };
}

/** Exports one schematic with kicad-cli; a failure to start it makes the next export look for the program again. */
const exportForKicad: ExportFn = async (schematic) => {
  const cli = await resolveKicadCli();
  if (!cli.ok) return cli;
  const r = await exportKicadNetlist(cli.value.path, schematic);
  if (!r.ok && (r.error.code === 'NOT_FOUND' || r.error.code === 'NOT_EXECUTABLE')) kicadCli = null;
  return r;
};

async function kicadStatus(): Promise<KicadStatus> {
  if (!kicadCli && !kicadCliError) await resolveKicadCli();
  return {
    cli: kicadCli ? { path: kicadCli.path, version: kicadCli.version, source: kicadCli.source } : null,
    error: kicadCli ? null : kicadCliError,
    savedPath: settings.kicadCliPath,
    projects: kicadInfos(),
  };
}

/** Names of the KiCad projects (`<name>.kicad_pro`) directly inside a folder. */
async function kicadProjectNames(folder: string): Promise<string[]> {
  try {
    return (await readdir(folder))
      .filter((n) => /\.kicad_pro$/i.test(n) && !n.startsWith('_autosave-'))
      .map((n) => n.replace(/\.kicad_pro$/i, ''));
  } catch (e) {
    console.error(`[main] cannot list ${folder}:`, e);
    return [];
  }
}

async function startKicadProjects(folder: string, s: SnapshotStore): Promise<void> {
  const names = await kicadProjectNames(folder);
  const started: KicadProjectWatcher[] = [];
  kicadWatchers.set(folderKey(folder), started);
  for (const name of names) {
    try {
      started.push(
        await KicadProjectWatcher.start(folder, name, exportForKicad, (sch, text) => s.addVersion(sch, text), {
          onState: () => sendKicadState(),
          onVersion: (meta, warnings) => {
            send({ type: 'version', meta, warnings });
            void notifyVersion(s, meta);
          },
          onSkipped: (skipped) => send({ type: 'skipped', ...skipped }),
          onError: (error, project) => {
            console.error(`[main] KiCad export of ${project} failed: ${error.code}: ${error.message}`);
            send({ type: 'kicad-error', project, error });
          },
        }),
      );
    } catch (e) {
      console.error(`[main] cannot follow the KiCad project ${name}:`, e);
    }
  }
  sendKicadState();
}

async function stopKicadProjects(key: string): Promise<void> {
  const list = kicadWatchers.get(key) ?? [];
  kicadWatchers.delete(key);
  for (const w of list) {
    try {
      await w.stop();
    } catch (e) {
      console.error(`[main] stopping the KiCad project ${w.name} failed:`, e);
    }
  }
}

async function backupKicadNow(): Promise<KicadBackupResult[]> {
  const out: KicadBackupResult[] = [];
  for (const w of [...kicadWatchers.values()].flat()) {
    const r = await w.snapshotNow();
    out.push({ project: w.name, status: r.status, ...(r.error ? { error: r.error } : {}) });
  }
  return out;
}

async function chooseKicadCli(): Promise<KicadStatus> {
  const opts = {
    title: 'kicad-cli.exe',
    properties: ['openFile' as const],
    filters: [{ name: 'kicad-cli', extensions: ['exe'] }, { name: 'All files', extensions: ['*'] }],
  };
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  const picked = r.canceled ? undefined : r.filePaths[0];
  if (!picked) return kicadStatus();
  const checked = await checkKicadCli(picked);
  if (!checked.ok) {
    // The choice does not work: keep the old setting and show why.
    return { ...(await kicadStatus()), error: checked.error };
  }
  settings = { ...settings, kicadCliPath: picked };
  await saveSettings(settingsFile, settings);
  kicadCli = null;
  kicadCliError = null;
  await resolveKicadCli(true);
  return kicadStatus();
}

// ---- JLC EDA -----------------------------------------------------------------------------------------------

function jlcInfos(): JlcProjectInfo[] {
  return [...jlcWatchers.values()].flat().map((w) => w.info);
}

function sendJlcState(): void {
  send({ type: 'jlc-state', projects: jlcInfos() });
}

/** Finds and checks the JLC EDA client (cached after success). A failure is remembered for the status but not cached. */
async function resolveJlcCli(force = false): Promise<JlcResult<JlcCliInfo & { source: FoundJlcCli['source'] }>> {
  if (!force && jlcCli) return { ok: true, value: jlcCli };
  const found = await findJlcCli({ savedPath: settings.jlcCliPath });
  if (!found) {
    jlcCli = null;
    jlcCliError = {
      code: 'NOT_FOUND',
      message: 'JLC EDA (lceda-pro.exe / easyeda-pro.exe) was not found. Install JLC EDA Pro 4.1.70 or newer, or choose the file in the settings.',
    };
    return { ok: false, error: jlcCliError };
  }
  const checked = await checkJlcCli(found.path);
  if (!checked.ok) {
    jlcCli = null;
    jlcCliError = checked.error;
    return checked;
  }
  jlcCli = { ...checked.value, source: found.source };
  jlcCliError = null;
  return { ok: true, value: jlcCli };
}

/** Exports one project through the JLC EDA client; a failure to start it makes the next export look for the program again. */
const exportForJlc: JlcExportFn = async (projectFile, request) => {
  const cli = await resolveJlcCli();
  if (!cli.ok) return cli;
  const r = await exportJlcNetlist(cli.value.path, projectFile, { allowOpenEditor: request?.allowOpenEditor === true });
  if (!r.ok && (r.error.code === 'NOT_FOUND' || r.error.code === 'NOT_EXECUTABLE')) jlcCli = null;
  return r;
};

async function jlcStatus(): Promise<JlcStatus> {
  if (!jlcCli && !jlcCliError) await resolveJlcCli();
  return {
    cli: jlcCli ? { path: jlcCli.path, version: jlcCli.version, source: jlcCli.source } : null,
    error: jlcCli ? null : jlcCliError,
    savedPath: settings.jlcCliPath,
    projects: jlcInfos(),
  };
}

async function startJlcProjects(folder: string, s: SnapshotStore): Promise<void> {
  const refs = await findJlcProjects(folder);
  const started: JlcProjectWatcher[] = [];
  jlcWatchers.set(folderKey(folder), started);
  for (const ref of refs) {
    try {
      started.push(
        await JlcProjectWatcher.start(ref.file, exportForJlc, (file, text) => s.addVersion(file, text), {
          onState: () => sendJlcState(),
          onVersion: (meta, warnings) => {
            send({ type: 'version', meta, warnings });
            void notifyVersion(s, meta);
          },
          onSkipped: (skipped) => send({ type: 'skipped', ...skipped }),
          onError: (error, project) => {
            console.error(`[main] JLC EDA export of ${project} failed: ${error.code}: ${error.message}`);
            send({ type: 'jlc-error', project, error });
          },
        }),
      );
    } catch (e) {
      console.error(`[main] cannot follow the JLC EDA project ${ref.name}:`, e);
    }
  }
  sendJlcState();
}

async function stopJlcProjects(key: string): Promise<void> {
  const list = jlcWatchers.get(key) ?? [];
  jlcWatchers.delete(key);
  for (const w of list) {
    try {
      await w.stop();
    } catch (e) {
      console.error(`[main] stopping the JLC EDA project ${w.name} failed:`, e);
    }
  }
}

async function backupJlcNow(): Promise<JlcBackupResult[]> {
  const out: JlcBackupResult[] = [];
  for (const w of [...jlcWatchers.values()].flat()) {
    const r = await w.snapshotNow();
    out.push({ project: w.name, status: r.status, ...(r.error ? { error: r.error } : {}) });
  }
  return out;
}

async function chooseJlcCli(): Promise<JlcStatus> {
  const opts = {
    title: 'lceda-pro.exe / easyeda-pro.exe',
    properties: ['openFile' as const],
    filters: [{ name: 'JLC EDA', extensions: ['exe'] }, { name: 'All files', extensions: ['*'] }],
  };
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  const picked = r.canceled ? undefined : r.filePaths[0];
  if (!picked) return jlcStatus();
  const checked = await checkJlcCli(picked);
  if (!checked.ok) {
    // The choice does not work: keep the old setting and show why.
    return { ...(await jlcStatus()), error: checked.error };
  }
  settings = { ...settings, jlcCliPath: picked };
  await saveSettings(settingsFile, settings);
  jlcCli = null;
  jlcCliError = null;
  await resolveJlcCli(true);
  return jlcStatus();
}

// ---- background: tray, start at login, daily backup -------------------------------------------------------

/** What the Windows login item starts: the portable exe itself (not its temporary unpack folder), hidden. */
function loginItemTarget(): { path: string; args: string[] } {
  const portable = process.env.PORTABLE_EXECUTABLE_FILE;
  return { path: portable && portable.trim() !== '' ? portable : process.execPath, args: ['--hidden'] };
}

/** Whether Windows starts the app at login (always false in the unpackaged app). */
function readOpenAtLogin(): boolean {
  if (!app.isPackaged) return false;
  try {
    const t = loginItemTarget();
    return app.getLoginItemSettings({ path: t.path, args: t.args }).openAtLogin;
  } catch (e) {
    console.error('[main] cannot read the login item:', e);
    return false;
  }
}

function applyOpenAtLogin(on: boolean): void {
  if (!app.isPackaged) throw new Error('Start at login is only available in the packaged app');
  const t = loginItemTarget();
  app.setLoginItemSettings({ openAtLogin: on, path: t.path, args: t.args });
}

function trayTexts(): { show: string; quit: string; hintTitle: string; hintBody: string } {
  return settings.language === 'zh'
    ? { show: '\u663e\u793a\u7a97\u53e3', quit: '\u9000\u51fa', hintTitle: 'SPICE Rewind \u4ecd\u5728\u8fd0\u884c', hintBody: '\u7a97\u53e3\u5df2\u6536\u5230\u6258\u76d8\uff0c\u76d1\u89c6\u548c\u5907\u4efd\u7ee7\u7eed\u8fdb\u884c\u3002\u53f3\u952e\u6258\u76d8\u56fe\u6807\u53ef\u4ee5\u9000\u51fa\u3002' }
    : { show: 'Show window', quit: 'Quit', hintTitle: 'SPICE Rewind is still running', hintBody: 'The window is in the tray; watching and backups go on. Right-click the tray icon to quit.' };
}

function updateTrayMenu(): void {
  if (!tray) return;
  const x = trayTexts();
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: x.show, click: () => focusWindow() },
      { type: 'separator' },
      {
        label: x.quit,
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
}

async function createTray(): Promise<void> {
  try {
    tray = new Tray(await appIcon(TRAY_ICON, 16));
    tray.setToolTip('SPICE Rewind');
    tray.on('click', () => focusWindow());
    updateTrayMenu();
  } catch (e) {
    // Without a tray icon the window must not hide on close, or the app could not be reached any more.
    console.error('[main] cannot create the tray icon:', e);
    tray = null;
  }
}

/** Hides the window instead of closing it while "keep running in the tray" is on. */
function onWindowClose(e: Electron.Event): void {
  if (quitting || !settings.closeToTray || !tray || !win) return;
  e.preventDefault();
  win.hide();
  if (!trayHintShown) {
    trayHintShown = true;
    const x = trayTexts();
    showSystemNotification({ title: x.hintTitle, body: x.hintBody }, focusWindow, () => undefined, WINDOW_ICON);
  }
}

/** Exports every JLC EDA project once a day at 23:59, even while the editor is open (always on). */
function startDailyTimer(): void {
  dailyTimer = setInterval(() => {
    const now = new Date();
    if (!isDailyDue(now, lastDailyDay)) return;
    lastDailyDay = localDayKey(now);
    const list = [...jlcWatchers.values()].flat();
    if (list.length > 0) console.log(`[main] daily JLC EDA backup of ${list.length} project(s)`);
    for (const w of list) {
      w.scheduledSnapshot().catch((e: unknown) => console.error(`[main] daily backup of ${w.name} failed:`, e));
    }
  }, 20_000);
  dailyTimer.unref?.();
}

function watchState(s: SnapshotStore, extra: Warning[] = []): WatchState {
  return {
    folders: [...watchers.values()].map((w) => w.folder),
    unavailable: settings.folders.filter((f) => !watchers.has(folderKey(f))),
    storeDir,
    kicadProjects: kicadInfos(),
    jlcProjects: jlcInfos(),
    versions: s.listVersions(),
    projects: s.listProjects(),
    warnings: [...s.warnings, ...extra],
  };
}

/** Saves the folder list; a failure becomes a warning instead of losing the folder that was just added. */
async function saveFolderList(folders: string[], warnings: Warning[]): Promise<void> {
  settings = { ...settings, folders };
  try {
    await saveSettings(settingsFile, settings);
  } catch (e) {
    console.error('[main] saving settings failed:', e);
    warnings.push({ code: 'SETTINGS_WRITE_FAILED', message: `Could not save settings to ${settingsFile}: ${errMsg(e)}` });
  }
}

async function addFolder(folder: unknown): Promise<WatchState> {
  if (typeof folder !== 'string' || folder.trim() === '') throw new Error('Folder path is required');
  const s = await ensureStore();
  if (!watchers.has(folderKey(folder)) && watchers.size >= MAX_FOLDERS) {
    throw new Error(`At most ${MAX_FOLDERS} folders can be watched`);
  }
  await startFolder(folder, s);
  const warnings: Warning[] = [];
  const key = folderKey(folder);
  const folders = settings.folders.some((f) => folderKey(f) === key) ? settings.folders : [...settings.folders, folder];
  await saveFolderList(folders, warnings);
  return watchState(s, warnings);
}

async function removeFolder(folder: unknown): Promise<WatchState> {
  if (typeof folder !== 'string' || folder.trim() === '') throw new Error('Folder path is required');
  const s = await ensureStore();
  const key = folderKey(folder);
  const entry = watchers.get(key);
  watchers.delete(key);
  if (entry) await entry.fw.stop();
  await stopKicadProjects(key);
  sendKicadState();
  await stopJlcProjects(key);
  sendJlcState();
  const warnings: Warning[] = [];
  await saveFolderList(
    settings.folders.filter((f) => folderKey(f) !== key),
    warnings,
  );
  return watchState(s, warnings);
}

/** Starts the folders saved in the settings. A folder that cannot be watched (moved, drive missing) is reported, not dropped. */
async function resumeWatching(): Promise<WatchState> {
  const s = await ensureStore();
  const warnings: Warning[] = [];
  for (const folder of settings.folders) {
    try {
      await startFolder(folder, s);
    } catch (e) {
      console.error(`[main] cannot watch ${folder}:`, e);
      warnings.push({ code: 'FOLDER_UNAVAILABLE', message: `Cannot watch ${folder}: ${errMsg(e)}` });
    }
  }
  return watchState(s, warnings);
}

async function processPair(raw: unknown): Promise<ProcessPairResult> {
  const req = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<ProcessPairRequest>;
  const newSeq = asSeq(req.newSeq, 'newSeq');
  const oldSeq = req.oldSeq === null || req.oldSeq === undefined ? null : asSeq(req.oldSeq, 'oldSeq');
  const diffMode = req.diffMode === 'topology' ? 'topology' : 'designator';
  const s = await ensureStore();
  const newSnap = await s.getVersion(newSeq);
  if (!newSnap) throw new Error(`Snapshot ${newSeq} not found`);
  const oldSnap = oldSeq === null ? undefined : await s.getVersion(oldSeq);
  if (oldSeq !== null && !oldSnap) throw new Error(`Snapshot ${oldSeq} not found`);
  if (oldSnap && oldSnap.projectId !== newSnap.projectId) {
    throw new Error('Versions from different projects cannot be compared');
  }
  const value = await getWorker().process({
    newModel: newSnap.model,
    sourceName: newSnap.sourceName,
    oldModel: oldSnap?.model ?? null,
    oldSourceName: oldSnap?.sourceName,
    diffMode,
    changedNetsOnly: req.changedNetsOnly === true,
    buildAiPack: req.buildAiPack === true,
  });
  return {
    ...value,
    warnings: [...s.warnings, ...value.warnings],
    oldMeta: oldSnap ? metaOf(oldSnap) : null,
    newMeta: metaOf(newSnap),
  };
}

function asText(v: unknown, name: string): string {
  if (typeof v !== 'string') throw new Error(`${name} must be a string`);
  if (v.length > MAX_IPC_TEXT) throw new Error(`${name} exceeds the ${MAX_IPC_TEXT}-character limit`);
  return v;
}

/** Keeps only a safe `.md` file name from a renderer-supplied suggestion. */
function safeReportName(v: unknown): string {
  const raw = typeof v === 'string' ? basename(v.trim()) : '';
  const cleaned = raw.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_');
  const name = cleaned === '' || cleaned === '.' || cleaned === '..' ? 'spice-rewind-report.md' : cleaned;
  return /\.md$/i.test(name) ? name : `${name}.md`;
}

async function exportReport(markdown: unknown, suggestedName: unknown): Promise<ExportReportResult> {
  const text = asText(markdown, 'markdown');
  const name = safeReportName(suggestedName);
  const dir = [...watchers.values()][0]?.folder ?? settings.folders[0] ?? app.getPath('documents');
  const opts = {
    title: 'Export review report',
    defaultPath: join(dir, name),
    filters: [{ name: 'Markdown', extensions: ['md'] }],
  };
  const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  if (r.canceled || !r.filePath) return { cancelled: true };
  const target = r.filePath;
  const tmp = `${target}.${process.pid}.tmp`;
  try {
    await writeFile(tmp, text, 'utf8');
    await rename(tmp, target);
  } catch (e) {
    console.error(`[main] exporting report to ${target} failed:`, e);
    try {
      await rm(tmp, { force: true });
    } catch (cleanupErr) {
      console.error(`[main] removing temp file ${tmp} failed:`, cleanupErr);
    }
    throw new Error(`Cannot write ${target}: ${errMsg(e)}`);
  }
  return { cancelled: false, path: target };
}

/** Provider ids are fixed slugs (validated), so they are safe in file names. One encrypted key file per provider. */
function aiKeyFileFor(provider: string): string {
  return join(app.getPath('userData'), `ai-key-${provider}.bin`);
}

async function aiView(): Promise<AiConfigView> {
  const eff = resolveAiConfig(aiSettings);
  return {
    provider: aiSettings.provider,
    customBaseUrl: aiSettings.customBaseUrl,
    baseUrl: eff.baseUrl,
    model: eff.model,
    keySet: await hasApiKey(aiKeyFileFor(aiSettings.provider)),
    encryptionAvailable: await keyCipher.isAvailable(),
  };
}

async function setAiConfig(raw: unknown): Promise<AiConfigView> {
  const patch = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<AiConfigPatch>;
  if (patch.provider !== undefined && !isProviderId(patch.provider)) throw new Error(`Unknown provider: ${String(patch.provider)}`);
  const provider = patch.provider ?? aiSettings.provider;
  const next: AiSettings = {
    provider,
    customBaseUrl: typeof patch.customBaseUrl === 'string' ? patch.customBaseUrl.trim() : aiSettings.customBaseUrl,
    models: { ...aiSettings.models },
  };
  if (typeof patch.model === 'string') next.models[provider] = patch.model.trim();
  if (typeof patch.apiKey === 'string') {
    if (patch.apiKey.trim() === '') throw new Error('API key is empty');
    await saveApiKey(aiKeyFileFor(provider), patch.apiKey.trim(), keyCipher);
  } else if (patch.apiKey === null) {
    await clearApiKey(aiKeyFileFor(provider));
  }
  await saveAiSettings(aiConfigFile, next);
  aiSettings = next;
  return aiView();
}

async function aiReview(pack: unknown, lang: unknown): Promise<string> {
  const text = asText(pack, 'pack');
  const key = await loadApiKey(aiKeyFileFor(aiSettings.provider), keyCipher);
  if (key === null) throw new Error('API key is not set. Open Settings to add it.');
  const r = await reviewWithAi({ config: resolveAiConfig(aiSettings), apiKey: key, pack: text, lang: lang === 'zh' ? 'zh' : 'en' });
  if (!r.ok) throw new Error(r.error);
  return r.text;
}

/** First-version installs stored a single key in ai-key.bin; it belongs to the custom provider. */
async function migrateLegacyAiKey(): Promise<void> {
  const legacy = join(app.getPath('userData'), 'ai-key.bin');
  const target = aiKeyFileFor(CUSTOM_PROVIDER);
  try {
    if ((await hasApiKey(legacy)) && !(await hasApiKey(target))) await rename(legacy, target);
  } catch (e) {
    console.error('[main] migrating the legacy AI key failed:', e);
  }
}

function asHexColor(v: unknown, name: string): string {
  if (typeof v !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(v)) throw new Error(`${name} must be a #rrggbb color`);
  return v;
}

function registerIpc(): void {
  handle(IPC.setTitleBarColors, async (background: unknown, foreground: unknown) => {
    const bg = asHexColor(background, 'background');
    const fg = asHexColor(foreground, 'foreground');
    if (win && !win.isDestroyed()) {
      win.setBackgroundColor(bg);
      win.setTitleBarOverlay({ color: bg, symbolColor: fg, height: TITLE_BAR_HEIGHT });
    }
    return null;
  });
  handle(IPC.getKicadStatus, kicadStatus);
  handle(IPC.chooseKicadCli, chooseKicadCli);
  handle(IPC.clearKicadCliPath, async () => {
    settings = { ...settings, kicadCliPath: null };
    await saveSettings(settingsFile, settings);
    kicadCli = null;
    kicadCliError = null;
    await resolveKicadCli(true);
    return kicadStatus();
  });
  handle(IPC.recheckKicad, async () => {
    kicadCli = null;
    kicadCliError = null;
    await resolveKicadCli(true);
    return kicadStatus();
  });
  handle(IPC.backupKicadNow, backupKicadNow);
  handle(IPC.getJlcStatus, jlcStatus);
  handle(IPC.chooseJlcCli, chooseJlcCli);
  handle(IPC.clearJlcCliPath, async () => {
    settings = { ...settings, jlcCliPath: null };
    await saveSettings(settingsFile, settings);
    jlcCli = null;
    jlcCliError = null;
    await resolveJlcCli(true);
    return jlcStatus();
  });
  handle(IPC.recheckJlc, async () => {
    jlcCli = null;
    jlcCliError = null;
    await resolveJlcCli(true);
    return jlcStatus();
  });
  handle(IPC.backupJlcNow, backupJlcNow);
  handle(IPC.getAiConfig, aiView);
  handle(IPC.setAiConfig, setAiConfig);
  handle(IPC.aiReview, aiReview);
  handle(IPC.exportReport, exportReport);
  handle(IPC.copyText, async (text: unknown) => {
    clipboard.writeText(asText(text, 'text'));
    return null;
  });
  handle(IPC.chooseFolder, async () => {
    const opts = { properties: ['openDirectory' as const], defaultPath: settings.folders[settings.folders.length - 1] };
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });
  handle(IPC.getSettings, async () => ({ ...settings, openAtLogin: readOpenAtLogin() }));
  handle(IPC.setSettings, async (patch: unknown) => {
    const next = sanitizeSettings({ ...settings, ...(typeof patch === 'object' && patch !== null ? patch : {}) }, settings);
    // The login item lives in Windows: apply it first, so a failure leaves the saved settings unchanged.
    if (next.openAtLogin !== readOpenAtLogin()) applyOpenAtLogin(next.openAtLogin);
    settings = next;
    await saveSettings(settingsFile, settings);
    updateTrayMenu();
    return { ...settings, openAtLogin: readOpenAtLogin() };
  });
  handle(IPC.addFolder, addFolder);
  handle(IPC.removeFolder, removeFolder);
  handle(IPC.resumeWatching, resumeWatching);
  handle(IPC.listVersions, async () => (await ensureStore()).listVersions());
  handle(IPC.listProjects, async () => (await ensureStore()).listProjects());
  // Project and version edits go through the shared store, which serializes them with the watchers' writes.
  handle(IPC.renameProject, async (id: unknown, name: unknown) => {
    const projectId = asProjectId(id, 'projectId');
    if (typeof name !== 'string') throw new Error('name must be a string');
    return (await ensureStore()).renameProject(projectId, name);
  });
  handle(IPC.mergeProjects, async (from: unknown, into: unknown) => {
    const fromId = asProjectId(from, 'fromId');
    const intoId = asProjectId(into, 'intoId');
    return (await ensureStore()).mergeProjects(fromId, intoId);
  });
  handle(IPC.splitVersion, async (seq: unknown) => (await ensureStore()).splitVersion(asSeq(seq, 'seq')));
  handle(IPC.previewPrune, async (day: unknown) => ({ count: (await ensureStore()).prunableBefore(dayStartMs(day)).length }));
  handle(IPC.pruneSnapshots, async (day: unknown) => (await ensureStore()).pruneBefore(dayStartMs(day)));
  handle(IPC.setVersionNote, async (seq: unknown, note: unknown) => {
    if (typeof note !== 'string') throw new Error('note must be a string');
    return (await ensureStore()).setNote(asSeq(seq, 'seq'), note);
  });
  handle(IPC.getVersion, async (seq: unknown) => {
    return ((await (await ensureStore()).getVersion(asSeq(seq, 'seq'))) ?? null);
  });
  handle(IPC.processPair, processPair);
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    title: 'SPICE Rewind',
    icon: WINDOW_ICON,
    backgroundColor: '#0b0702',
    // Integrated amber CRT title bar: native caption buttons are drawn over the renderer header.
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0b0702', symbolColor: '#ffb000', height: TITLE_BAR_HEIGHT },
    show: false,
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });
  if (process.platform === 'win32') win.setIcon(WINDOW_ICON);
  win.once('ready-to-show', () => {
    if (!START_HIDDEN) win?.show();
  });
  win.on('close', onWindowClose);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  // Minimal role-based context menu: only for editable fields or selected text (the application menu is removed).
  win.webContents.on('context-menu', (_e, params) => {
    const items: Electron.MenuItemConstructorOptions[] = [];
    if (params.isEditable) {
      items.push({ role: 'cut', enabled: params.editFlags.canCut }, { role: 'copy', enabled: params.editFlags.canCopy }, { role: 'paste', enabled: params.editFlags.canPaste }, { type: 'separator' }, { role: 'selectAll' });
    } else if (params.selectionText.trim() !== '') {
      items.push({ role: 'copy' }, { type: 'separator' }, { role: 'selectAll' });
    }
    if (items.length > 0) Menu.buildFromTemplate(items).popup({ window: win ?? undefined });
  });
  // Development-only shortcuts (unpackaged builds): Ctrl+Shift+I toggles DevTools, Ctrl+R reloads.
  if (!app.isPackaged) {
    win.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || !input.control) return;
      const key = input.key.toLowerCase();
      if (input.shift && key === 'i') {
        win?.webContents.toggleDevTools();
        event.preventDefault();
      } else if (!input.shift && key === 'r') {
        win?.webContents.reload();
        event.preventDefault();
      }
    });
  }
  win.on('closed', () => {
    win = null;
  });
  win.loadFile(RENDERER_HTML).catch((e: unknown) => {
    console.error('[main] failed to load renderer:', e);
    dialog.showErrorBox('SPICE Rewind', `Failed to load the UI: ${errMsg(e)}`);
  });
}

/** Closes all watchers (cancels debounce timers, drains in-flight snapshot writes) and the worker. */
function cleanup(): Promise<void> {
  if (!cleanupPromise) {
    cleanupPromise = (async () => {
      if (dailyTimer) clearInterval(dailyTimer);
      dailyTimer = null;
      tray?.destroy();
      tray = null;
      for (const key of [...kicadWatchers.keys()]) await stopKicadProjects(key);
      for (const key of [...jlcWatchers.keys()]) await stopJlcProjects(key);
      const entries = [...watchers.values()];
      watchers.clear();
      for (const { folder, fw } of entries) {
        try {
          await fw.stop();
        } catch (e) {
          console.error(`[main] watcher stop failed for ${folder}:`, e);
        }
      }
      const w = worker;
      worker = null;
      try {
        if (w) await w.dispose();
      } catch (e) {
        console.error('[main] worker dispose failed:', e);
      }
      cleanedUp = true;
    })();
  }
  return cleanupPromise;
}

app.on('before-quit', (e) => {
  quitting = true;
  if (cleanedUp) return;
  e.preventDefault();
  void cleanup().then(() => app.quit());
});

app.on('second-instance', () => focusWindow());

app.on('window-all-closed', () => {
  void cleanup().then(() => app.quit());
});

app
  .whenReady()
  .then(async () => {
    if (!primaryInstance) return;
    // Windows groups taskbar buttons by this id and remembers their icon. Development runs (electron.exe, with
    // Electron's own icon) get another id, so they never leave Electron's icon on the packaged app's buttons.
    if (process.platform === 'win32') app.setAppUserModelId(app.isPackaged ? 'dev.spicerewind.app' : 'dev.spicerewind.app.development');
    settingsFile = join(app.getPath('userData'), 'settings.json');
    settings = await loadSettings(settingsFile);
    storeDir = join(app.getPath('userData'), 'snapshots');
    aiConfigFile = join(app.getPath('userData'), 'ai-config.json');
    aiSettings = await loadAiSettings(aiConfigFile);
    await migrateLegacyAiKey();
    Menu.setApplicationMenu(null);
    registerIpc();
    await createTray();
    createWindow();
    startDailyTimer();
  })
  .catch((e: unknown) => {
    console.error('[main] startup failed:', e);
    dialog.showErrorBox('SPICE Rewind', `Startup failed: ${errMsg(e)}`);
    app.exit(1);
  });
