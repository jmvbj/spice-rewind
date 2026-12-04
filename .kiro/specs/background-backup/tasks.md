# Implementation Plan: Background backup

## Overview
Adapter changes first, then the main process, then the settings UI.

## Tasks
- [x] 1. Adapter: several schematics, allow an open editor
  - _Requirements: 3.3, 4.1, 4.3_
- [x] 2. Watcher: scheduled snapshot, sink per schematic, combined outcome
  - _Requirements: 3.2, 4.2, 4.4_
- [x] 3. `src/node/dailySchedule.ts`
  - _Requirements: 3.2, 3.5_
- [x] 4. Main process: settings fields, login item, tray, close to tray, single instance, `--hidden`, daily timer
  - _Requirements: 1.1-1.4, 2.1-2.4, 3.1, 3.2_
- [x] 5. Settings group "Background" with three switches, English and Chinese
  - _Requirements: 1.1, 2.2, 3.1_
- [x] 6. Tests, docs, package

## Notes
- Several schematics are covered by unit tests only.

## Task Dependency Graph
```json
{
  "waves": [
    { "id": 0, "tasks": ["1", "3"] },
    { "id": 1, "tasks": ["2"] },
    { "id": 2, "tasks": ["4"] },
    { "id": 3, "tasks": ["5"] },
    { "id": 4, "tasks": ["6"] }
  ]
}
```