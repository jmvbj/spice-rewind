// Electron main process: window, IPC, folder watcher, snapshot store, worker thread, graceful quit.
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, safeStorage } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, sep } from 'node:path';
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
  WatchStarted,
} from './bridge';
import { IPC, MAX_IPC_TEXT } from './channels';
import { DEFAULT_SETTINGS, loadSettings, sanitizeSettings, saveSettings } from './settings';
import { buildVersionNotice, showSystemNotification } from './notify';

const HERE = dirname(fileURLToPath(import.meta.url));
const PRELOAD = join(HERE, 'preload.cjs');
// worker_threads cannot reliably load scripts from inside app.asar; electron-builder unpacks them (asarUnpack).
const WORKER = app.isPackaged
  ? join(HERE, 'worker.js').replace(`app.asar${sep}`, `app.asar.unpacked${sep}`)
  : join(HERE, 'worker.js');
const RENDERER_HTML = join(HERE, '..', 'web', 'index.html');
// build/icon.png is packaged inside app.asar (see `files` in electron-builder.yml); dist/main -> ../../build works in dev and packaged.
const WINDOW_ICON = join(HERE, '..', '..', 'build', 'icon.png');

/** Must equal the renderer header height (.crt.desktop .app-header in crt.css). */
const TITLE_BAR_HEIGHT = 36;

let win: BrowserWindow | null = null;
let watcher: FolderWatcher | null = null;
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

function requireWatcher(): FolderWatcher {
  if (!watcher) throw new Error('No folder is being watched');
  return watcher;
}

function asProjectId(v: unknown, name: string): string {
  if (typeof v !== 'string' || v === '') throw new Error(` must be a project id`);
  return v;
}

function requireFolder(): string {
  if (!watcher) throw new Error('No folder is being watched');
  return watcher.folder;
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
  };
}

function asSeq(v: unknown, name: string): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0) throw new Error(`${name} must be a positive integer`);
  return v;
}

async function stopWatcher(): Promise<void> {
  const w = watcher;
  watcher = null;
  if (w) await w.stop();
}

function focusWindow(): void {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** Shows the OS notification for a new snapshot; falls back to an in-window notice. */
async function notifyVersion(folder: string, meta: SnapshotMeta): Promise<void> {
  try {
    const store = await SnapshotStore.open(folder);
    const text = await buildVersionNotice(store, meta);
    showSystemNotification(text, focusWindow, () => send({ type: 'notice', text: `${text.title}: ${text.body}` }));
  } catch (e) {
    console.error('[main] new-version notification failed:', e);
    send({ type: 'notice', text: `SPICE Rewind \u2014 version #${meta.seq}: ${meta.sourceName}` });
  }
}

async function startWatching(folder: unknown): Promise<WatchStarted> {
  if (typeof folder !== 'string' || folder.trim() === '') throw new Error('Folder path is required');
  const info = await stat(folder);
  if (!info.isDirectory()) throw new Error(`Not a folder: ${folder}`);
  await stopWatcher();
  const fw = await FolderWatcher.start(folder, {
    onVersion: (meta, warnings) => {
      send({ type: 'version', meta, warnings });
      void notifyVersion(folder, meta);
    },
    onSkipped: (s) => send({ type: 'skipped', ...s }),
    onError: (err, filePath) => {
      console.error(`[main] watcher error${filePath ? ` (${filePath})` : ''}: ${err.message}`);
      send({ type: 'error', message: err.message, filePath });
    },
    onReady: () => send({ type: 'ready', folder }),
  });
  watcher = fw;
  settings = { ...settings, folder };
  const warnings: Warning[] = [];
  try {
    await saveSettings(settingsFile, settings);
  } catch (e) {
    console.error('[main] saving settings failed:', e);
    warnings.push({ code: 'SETTINGS_WRITE_FAILED', message: `Could not save settings to ${settingsFile}: ${errMsg(e)}` });
  }
  const store = await SnapshotStore.open(folder);
  warnings.push(...store.warnings);
  return { folder, versions: store.listVersions(), projects: store.listProjects(), warnings };
}

async function processPair(raw: unknown): Promise<ProcessPairResult> {
  const req = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<ProcessPairRequest>;
  const newSeq = asSeq(req.newSeq, 'newSeq');
  const oldSeq = req.oldSeq === null || req.oldSeq === undefined ? null : asSeq(req.oldSeq, 'oldSeq');
  const diffMode = req.diffMode === 'topology' ? 'topology' : 'designator';
  const store = await SnapshotStore.open(requireFolder());
  const newSnap = await store.getVersion(newSeq);
  if (!newSnap) throw new Error(`Snapshot ${newSeq} not found`);
  const oldSnap = oldSeq === null ? undefined : await store.getVersion(oldSeq);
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
    warnings: [...store.warnings, ...value.warnings],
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
  const dir = watcher?.folder ?? settings.folder ?? app.getPath('documents');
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
  handle(IPC.getAiConfig, aiView);
  handle(IPC.setAiConfig, setAiConfig);
  handle(IPC.aiReview, aiReview);
  handle(IPC.exportReport, exportReport);
  handle(IPC.copyText, async (text: unknown) => {
    clipboard.writeText(asText(text, 'text'));
    return null;
  });
  handle(IPC.chooseFolder, async () => {
    const opts = { properties: ['openDirectory' as const], defaultPath: settings.folder ?? undefined };
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });
  handle(IPC.getSettings, async () => ({ ...settings }));
  handle(IPC.setSettings, async (patch: unknown) => {
    settings = sanitizeSettings({ ...settings, ...(typeof patch === 'object' && patch !== null ? patch : {}) }, settings);
    await saveSettings(settingsFile, settings);
    return { ...settings };
  });
  handle(IPC.startWatching, startWatching);
  handle(IPC.stopWatching, async () => {
    await stopWatcher();
    return null;
  });
  handle(IPC.listVersions, async () => (await SnapshotStore.open(requireFolder())).listVersions());
  handle(IPC.listProjects, async () => (await SnapshotStore.open(requireFolder())).listProjects());
  // Project edits go through the watcher's own store instance (and its write queue) so nothing is overwritten.
  handle(IPC.renameProject, async (id: unknown, name: unknown) => {
    const w = requireWatcher();
    const projectId = asProjectId(id, 'projectId');
    if (typeof name !== 'string') throw new Error('name must be a string');
    return w.runExclusive(() => w.store.renameProject(projectId, name));
  });
  handle(IPC.mergeProjects, async (from: unknown, into: unknown) => {
    const w = requireWatcher();
    const fromId = asProjectId(from, 'fromId');
    const intoId = asProjectId(into, 'intoId');
    return w.runExclusive(() => w.store.mergeProjects(fromId, intoId));
  });
  handle(IPC.splitVersion, async (seq: unknown) => {
    const w = requireWatcher();
    const n = asSeq(seq, 'seq');
    return w.runExclusive(() => w.store.splitVersion(n));
  });
  handle(IPC.getVersion, async (seq: unknown) => {
    const store = await SnapshotStore.open(requireFolder());
    return (await store.getVersion(asSeq(seq, 'seq'))) ?? null;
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
  win.once('ready-to-show', () => win?.show());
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

/** Closes the watcher (cancels debounce timers, drains in-flight snapshot writes) and the worker. */
function cleanup(): Promise<void> {
  if (!cleanupPromise) {
    cleanupPromise = (async () => {
      try {
        await stopWatcher();
      } catch (e) {
        console.error('[main] watcher stop failed:', e);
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
  if (cleanedUp) return;
  e.preventDefault();
  void cleanup().then(() => app.quit());
});

app.on('window-all-closed', () => {
  void cleanup().then(() => app.quit());
});

app
  .whenReady()
  .then(async () => {
    if (process.platform === 'win32') app.setAppUserModelId('dev.spicerewind.app');
    settingsFile = join(app.getPath('userData'), 'settings.json');
    settings = await loadSettings(settingsFile);
    aiConfigFile = join(app.getPath('userData'), 'ai-config.json');
    aiSettings = await loadAiSettings(aiConfigFile);
    await migrateLegacyAiKey();
    Menu.setApplicationMenu(null);
    registerIpc();
    createWindow();
  })
  .catch((e: unknown) => {
    console.error('[main] startup failed:', e);
    dialog.showErrorBox('SPICE Rewind', `Startup failed: ${errMsg(e)}`);
    app.exit(1);
  });
