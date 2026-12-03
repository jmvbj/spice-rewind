// IPC channel names shared by main and preload. Pure constants, bundled into both.
export const IPC = {
  chooseFolder: 'spice-rewind:choose-folder',
  getSettings: 'spice-rewind:get-settings',
  setSettings: 'spice-rewind:set-settings',
  addFolder: 'spice-rewind:add-folder',
  removeFolder: 'spice-rewind:remove-folder',
  resumeWatching: 'spice-rewind:resume-watching',
  setVersionNote: 'spice-rewind:set-version-note',
  getKicadStatus: 'spice-rewind:get-kicad-status',
  chooseKicadCli: 'spice-rewind:choose-kicad-cli',
  clearKicadCliPath: 'spice-rewind:clear-kicad-cli-path',
  recheckKicad: 'spice-rewind:recheck-kicad',
  backupKicadNow: 'spice-rewind:backup-kicad-now',
  listVersions: 'spice-rewind:list-versions',
  getVersion: 'spice-rewind:get-version',
  processPair: 'spice-rewind:process-pair',
  exportReport: 'spice-rewind:export-report',
  copyText: 'spice-rewind:copy-text',
  getAiConfig: 'spice-rewind:get-ai-config',
  setAiConfig: 'spice-rewind:set-ai-config',
  aiReview: 'spice-rewind:ai-review',
  setTitleBarColors: 'spice-rewind:set-title-bar-colors',
  listProjects: 'spice-rewind:list-projects',
  renameProject: 'spice-rewind:rename-project',
  mergeProjects: 'spice-rewind:merge-projects',
  splitVersion: 'spice-rewind:split-version',
  event: 'spice-rewind:event',
} as const;

/** Upper bound for text sent over the export/clipboard IPC (characters). */
export const MAX_IPC_TEXT = 5 * 1024 * 1024;
