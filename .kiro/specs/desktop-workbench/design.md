# Design Document

Feature: Desktop Workbench Extensions (backfilled). The design below describes code that already exists.

## Overview
The features sit in the existing layers: pure logic in `src/core/`, files and processes in `src/node/`, Electron in `src/main/`, UI in `src/renderer/`. Nothing in `src/core/` imports Node, Electron or the DOM.

## Architecture
- Every watched folder has its own `FolderWatcher`; all of them call `SnapshotStore.addVersion` on one store opened with `SnapshotStore.openAt(%APPDATA%\spice-rewind\snapshots)`.
- `addVersion` parses the netlist, computes the project identity (`src/core/project.ts`) and assigns the version to a project inside one write lock.
- The renderer reads the store only through IPC (`listVersions`, `listProjects`, `renameProject`, `mergeProjects`, `splitVersion`, `setVersionNote`).
- AI review: the renderer builds the pack, the main process holds the key and sends the request (`src/node/aiClient.ts`).

## Components and Interfaces
| Feature | Code | Tests |
|---|---|---|
| Project identity and matching | `src/core/project.ts` (`KEY_WEIGHT` 0.6, `OVERLAP_WEIGHT` 0.4, `PRIMARY_SHARE` 0.7, `MATCH_THRESHOLD` 0.6) | `project.test.ts` |
| Projects in the store, migration, rename, merge, split | `src/node/snapshotStore.ts` (`projects.json`, `ensureClassified`) | `projectStore.test.ts`, `snapshotStore.test.ts` |
| Shared store and several folders | `SnapshotStore.openAt`, write mutex, `src/main/main.ts` (`MAX_FOLDERS` 20) | `sharedStore.test.ts`, `watcher.test.ts`, `settings.test.ts` |
| Notes | `SnapshotStore.setNote`, `MAX_NOTE_CHARS` 200 | `snapshotStore.test.ts` |
| Timeline grouped by project, pair mode | `src/renderer/state/timeline.ts`, `panes/VersionTimelinePane.tsx` | `timeline.test.ts`, `timeline.projects.test.ts`, `workbench.projects.test.ts` |
| Settings dialog and groups | `panes/SettingsDialog.tsx`, `panes/SettingsGroup.tsx`, `src/main/settings.ts` | `settings.test.ts`, `i18n.test.ts` |
| Theme | `src/renderer/theme.ts` (`MIN_CONTRAST` 4.5, `sanitizeTheme`), IPC `setTitleBarColors` | `theme.test.ts` |
| AI review | `src/core/aiPresets.ts`, `src/main/aiConfig.ts` (cipher injected: Electron `safeStorage`), `src/node/aiClient.ts` (`AI_TIMEOUT_MS` 120 s, URL check) | `aiConfig.test.ts`, `aiClient.test.ts`, `aiPack.test.ts` |
| CLI and MCP see projects | `src/cli/*`, `src/mcp/server.ts` | `cli.projects.test.ts`, `mcp.projects.test.ts` |

## Data Models
- `index.json`: list of `SnapshotMeta` (`seq`, `timestamp`, `sourceName`, `hash`, `componentCount`, `netCount`, `projectId`, `rev`, `sourceDir`, optional `note`).
- `projects.json`: project records (`id`, `name`, `nameLocked`, identity keys).
- `settings.json` (main process): `folders`, `kicadCliPath`, `jlcCliPath`, `reducedEffects`, `language`, `sound`.
- AI: `ai.json` (provider, custom URL, model per provider) and one encrypted key file per provider.
- Theme: `localStorage` key `spiceRewind.theme` (`fg`, `bg`).

## Correctness Properties
### Property 1: Different main chips never share a project
For any two netlists whose main chips differ, the store assigns them to different projects.
**Validates: Requirements 1.2**

### Property 2: Same text, one version
Adding the same netlist text twice gives one version; the second call is reported as a duplicate.
**Validates: Requirements 2.4**

### Property 3: Loaded settings are always valid
For any stored value, the loaded settings and theme are valid: unknown or ill-typed values fall back to defaults, and a theme below the contrast limit becomes the default theme.
**Validates: Requirements 4.3, 5.2**

## Error Handling
- Store writes go to a temporary file and are renamed; a failed note save restores the old note.
- A folder that cannot be watched becomes an "unavailable" entry, not an error that stops the other folders.
- AI: no key, an invalid URL, a timeout and an HTTP error each return a message; nothing throws into the UI.

## Testing Strategy
Unit tests listed in the table above; properties 1 to 3 are covered by `project.test.ts`, `snapshotStore.test.ts`, `settings.test.ts` and `theme.test.ts`.

## Open points
- The store location is fixed; there is no setting to move it and no limit on how many versions are kept.
- The match threshold was chosen on the sample boards. Two different designs with the same MCU fall into one project and must be split by hand.