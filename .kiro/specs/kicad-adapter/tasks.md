# Implementation Plan: KiCad Adapter

## Tasks

- [x] 1. Core: KiCad net names
  - `isAutoNet` matches `unconnected-(`; `isPowerNet` and `isGroundNet` classify `/NAME` by the part after the last `/`
  - Tests in `test/unit/rules.test.ts` and a SPICE/audit test
  - _Requirements: 7.1, 7.2, 7.3_
- [x] 2. Adapter module `src/node/kicadCli.ts`
  - [x] 2.1 `normalizeKicadNetlist`, error types, `RunFn` wrapper around `execFile`
    - _Requirements: 2.1, 2.5, 5.1_
  - [x] 2.2 `findKicadCli` with injected file system
    - _Requirements: 1.1, 1.2, 1.3_
  - [x] 2.3 `checkKicadCli` (version, export support)
    - _Requirements: 1.4, 1.5, 6.1, 6.2_
  - [x] 2.4 `exportKicadNetlist` (temp directory, timeout, cleanup, error mapping)
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 6.1, 6.2_
  - [x] 2.5 Unit tests with injected dependencies, plus the real-world test that skips when KiCad is missing
- [x] 3. Project watcher `src/node/kicadProject.ts`
  - [x] 3.1 Lock-file, startup, idle and manual triggers; single in-flight export
    - _Requirements: 3.3, 4.1, 4.2, 4.3, 4.4, 4.6, 4.7_
  - [x] 3.2 Stale lock detection with a process check
    - _Requirements: 4.5_
  - [x] 3.3 Tests with a fake exporter
- [x] 4. Main process and IPC
  - [x] 4.1 Settings field `kicadCliPath`; create a project watcher for each watched folder with a `.kicad_pro`; stop it with the folder
    - _Requirements: 3.1, 3.2_
  - [x] 4.2 IPC: status, choose CLI, check CLI, back up now; events for project state
    - _Requirements: 6.3, 6.4, 6.5, 8.1, 8.2_
- [x] 5. Renderer
  - [x] 5.1 KiCad section in settings and project list with "back up now" in the timeline pane
    - _Requirements: 8.1, 8.2_
  - [x] 5.2 Gear icon button next to the window buttons
    - _Requirements: 8.3_
- [x] 6. Documentation: README, steering `product.md`, `structure.md`, `tech.md`
- [x] 7. Checkpoint: typecheck, tests, build and package