# Implementation Plan: Desktop Workbench Extensions

## Overview
Backfilled spec: these tasks were carried out before this document was written.

## Tasks
- [x] 1. Project identity in `src/core/project.ts`
  - _Requirements: 1.1, 1.2, 1.3, 1.4_
- [x] 2. Projects in the snapshot store: naming, rename, merge, split, migration
  - _Requirements: 1.5, 1.6, 1.7, 1.8_
- [x] 3. Shared store, several folders, unavailable folders, write mutex, oldest-first scan
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_
- [x] 4. Version notes
  - _Requirements: 3.1, 3.2_
- [x] 5. Settings dialog, gear button, collapsible groups
  - _Requirements: 4.1, 4.2, 4.3, 4.4_
- [x] 6. Theme with contrast limit and title-bar colours
  - _Requirements: 5.1, 5.2, 5.3_
- [x] 7. AI review: presets, encrypted keys, URL check, timeout, result download
  - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6_

- [x] 8. Clean up old versions: `SnapshotStore.prunableBefore` / `pruneBefore`, IPC `previewPrune` / `pruneSnapshots`, settings control, `test/unit/prune.test.ts`
  - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5_

## Notes
- Design properties 1 to 3 are checked by the existing unit tests named in design.md.

## Task Dependency Graph
```json
{
  "waves": [
    { "id": 0, "tasks": ["1", "4", "5", "6", "7"] },
    { "id": 1, "tasks": ["2", "3"] },
    { "id": 2, "tasks": ["8"] }
  ]
}
```