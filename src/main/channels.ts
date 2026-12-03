// IPC channel names shared by main and preload. Pure constants, bundled into both.
export const IPC = {
  chooseFolder: 'spice-rewind:choose-folder',
  getSettings: 'spice-rewind:get-settings',
  setSettings: 'spice-rewind:set-settings',
  startWatching: 'spice-rewind:start-watching',
  stopWatching: 'spice-rewind:stop-watching',
  listVersions: 'spice-rewind:list-versions',
  getVersion: 'spice-rewind:get-version',
  processPair: 'spice-rewind:process-pair',
  exportReport: 'spice-rewind:export-report',
  copyText: 'spice-rewind:copy-text',
  event: 'spice-rewind:event',
} as const;

/** Upper bound for text sent over the export/clipboard IPC (characters). */
export const MAX_IPC_TEXT = 5 * 1024 * 1024;
