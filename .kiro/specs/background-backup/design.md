# Design Document

Feature: Background backup.

## Overview
Main-process features (tray, login item, daily timer, single instance) plus two changes in the JLC EDA adapter (allow an open editor, several schematics).

## Architecture
- `src/main/main.ts`: `Tray`, `app.setLoginItemSettings`, `app.requestSingleInstanceLock`, a 20 s interval that asks `isDailyDue`.
- `src/node/dailySchedule.ts`: pure time helpers (`localDayKey`, `isDailyDue`), the fixed time 23:59.
- `src/node/jlcCli.ts`: `exportJlcNetlist(cli, file, { allowOpenEditor })` returns `JlcNetlist[]`.
- `src/node/jlcProject.ts`: `scheduledSnapshot()`; the sink is called once per schematic.
- Renderer: `panes/BackgroundSettings.tsx`, two toggles placed at the end of the General group (`generalExtra` of `SettingsDialog`).

## Components and Interfaces
- `DesktopSettings` gains `openAtLogin` (default false; read from Windows on every `getSettings`) and `closeToTray` (default true). The daily backup has no setting.
- Login item target: `process.env.PORTABLE_EXECUTABLE_FILE` when set (portable build), else `process.execPath`; argument `--hidden`. Only in the packaged app.
- `JlcNetlist = { schematic: string; text: string }`.
- `ExportFn(projectFile, { allowOpenEditor })`.

## Data Models
`settings.json`: the two new booleans. No change to the snapshot store.

## Correctness Properties

### Property 1: The daily backup runs at most once per day
For any sequence of check times, `isDailyDue` is true at most once per local day, and only at or after 23:59.
**Validates: Requirements 3.2**

### Property 2: Source names stay unique per schematic
For a project with several schematics, every schematic gets its own source name; with one schematic the name equals the project file name.
**Validates: Requirements 4.2**

## Error Handling
- Login item failures (for example in the unpackaged app) are returned as an IPC error and shown in the settings.
- A failed daily export is reported like any other export error and is not retried until the next day or the next file change.
- The script checks each schematic; an empty result raises `EMPTY_OUTPUT`, no schematic raises `NO_SCHEMATIC`.

## Testing Strategy
Unit tests for `dailySchedule`, the settings fields, the adapter with a scripted fake client (several schematics, editor open allowed, client not stopped), and the watcher (scheduled run, sink per schematic). Several schematics were not tried against a real project.

## Open points
- Whether `getNetlistFile` exports all pages of a multi-page schematic is not verified.