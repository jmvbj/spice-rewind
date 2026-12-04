// Sandboxed preload: exposes a minimal typed API; raw ipcRenderer never reaches the page.
import { contextBridge, ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
import type { SpiceRewindApi, WatchEvent } from './bridge';
import { IPC } from './channels';

const api: SpiceRewindApi = {
  chooseFolder: () => ipcRenderer.invoke(IPC.chooseFolder),
  getSettings: () => ipcRenderer.invoke(IPC.getSettings),
  setSettings: (patch) => ipcRenderer.invoke(IPC.setSettings, patch),
  addFolder: (folder) => ipcRenderer.invoke(IPC.addFolder, folder),
  removeFolder: (folder) => ipcRenderer.invoke(IPC.removeFolder, folder),
  resumeWatching: () => ipcRenderer.invoke(IPC.resumeWatching),
  setVersionNote: (seq, note) => ipcRenderer.invoke(IPC.setVersionNote, seq, note),
  getKicadStatus: () => ipcRenderer.invoke(IPC.getKicadStatus),
  chooseKicadCli: () => ipcRenderer.invoke(IPC.chooseKicadCli),
  clearKicadCliPath: () => ipcRenderer.invoke(IPC.clearKicadCliPath),
  recheckKicad: () => ipcRenderer.invoke(IPC.recheckKicad),
  backupKicadNow: () => ipcRenderer.invoke(IPC.backupKicadNow),
  getJlcStatus: () => ipcRenderer.invoke(IPC.getJlcStatus),
  chooseJlcCli: () => ipcRenderer.invoke(IPC.chooseJlcCli),
  clearJlcCliPath: () => ipcRenderer.invoke(IPC.clearJlcCliPath),
  recheckJlc: () => ipcRenderer.invoke(IPC.recheckJlc),
  backupJlcNow: () => ipcRenderer.invoke(IPC.backupJlcNow),
  previewPrune: (day) => ipcRenderer.invoke(IPC.previewPrune, day),
  pruneSnapshots: (day) => ipcRenderer.invoke(IPC.pruneSnapshots, day),
  listVersions: () => ipcRenderer.invoke(IPC.listVersions),
  listProjects: () => ipcRenderer.invoke(IPC.listProjects),
  renameProject: (projectId, name) => ipcRenderer.invoke(IPC.renameProject, projectId, name),
  mergeProjects: (fromId, intoId) => ipcRenderer.invoke(IPC.mergeProjects, fromId, intoId),
  splitVersion: (seq) => ipcRenderer.invoke(IPC.splitVersion, seq),
  getVersion: (seq) => ipcRenderer.invoke(IPC.getVersion, seq),
  processPair: (req) => ipcRenderer.invoke(IPC.processPair, req),
  exportReport: (markdown, suggestedName) => ipcRenderer.invoke(IPC.exportReport, markdown, suggestedName),
  copyText: (text) => ipcRenderer.invoke(IPC.copyText, text),
  getAiConfig: () => ipcRenderer.invoke(IPC.getAiConfig),
  setAiConfig: (patch) => ipcRenderer.invoke(IPC.setAiConfig, patch),
  aiReview: (pack, lang) => ipcRenderer.invoke(IPC.aiReview, pack, lang),
  setTitleBarColors: (background, foreground) => ipcRenderer.invoke(IPC.setTitleBarColors, background, foreground),
  onEvent: (listener) => {
    const handler = (_e: IpcRendererEvent, event: WatchEvent) => listener(event);
    ipcRenderer.on(IPC.event, handler);
    return () => {
      ipcRenderer.removeListener(IPC.event, handler);
    };
  },
};

contextBridge.exposeInMainWorld('spiceRewind', api);
