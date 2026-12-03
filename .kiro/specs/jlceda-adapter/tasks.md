# Implementation Plan: JLC EDA Adapter

## Tasks
- [x] 1. `src/node/jlcCli.ts`: types, `findJlcCli`, `checkJlcCli`, `exportJlcNetlist`
  - _Requirements: 1.1-1.5, 2.1-2.6, 4.1, 4.3_
- [x] 2. `src/node/jlcProject.ts`: `findJlcProjects`, `JlcProjectWatcher`
  - _Requirements: 3.1-3.5_
- [x] 3. Unit tests and the real-world test
- [x] 4. Main process: settings `jlcCliPath`, IPC, events, watcher lifecycle
  - _Requirements: 4.2, 5.1-5.3_
- [x] 5. Renderer: settings section, project list, backup button, Chinese and English text
  - _Requirements: 5.1, 5.2, 4.2_
- [x] 6. Docs (README, steering), full tests, package, smoke test