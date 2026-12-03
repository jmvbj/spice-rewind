// Sandboxed preload: exposes a minimal typed API; raw ipcRenderer never reaches the page.
import { contextBridge, ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
import type { SpiceRewindApi, WatchEvent } from './bridge';
import { IPC } from './channels';

const api: SpiceRewindApi = {
  chooseFolder: () => ipcRenderer.invoke(IPC.chooseFolder),
  getSettings: () => ipcRenderer.invoke(IPC.getSettings),
  setSettings: (patch) => ipcRenderer.invoke(IPC.setSettings, patch),
  startWatching: (folder) => ipcRenderer.invoke(IPC.startWatching, folder),
  stopWatching: () => ipcRenderer.invoke(IPC.stopWatching),
  listVersions: () => ipcRenderer.invoke(IPC.listVersions),
  getVersion: (seq) => ipcRenderer.invoke(IPC.getVersion, seq),
  processPair: (req) => ipcRenderer.invoke(IPC.processPair, req),
  exportReport: (markdown, suggestedName) => ipcRenderer.invoke(IPC.exportReport, markdown, suggestedName),
  copyText: (text) => ipcRenderer.invoke(IPC.copyText, text),
  onEvent: (listener) => {
    const handler = (_e: IpcRendererEvent, event: WatchEvent) => listener(event);
    ipcRenderer.on(IPC.event, handler);
    return () => {
      ipcRenderer.removeListener(IPC.event, handler);
    };
  },
};

contextBridge.exposeInMainWorld('spiceRewind', api);
