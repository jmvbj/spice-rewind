# Implementation Plan: Submission and release

## Overview
Check, package, publish, then update the texts with the real links.

## Tasks
- [ ] 1. Scan the whole git history for secrets and private files
  - _Requirements: 1.1, 1.2, 1.3_
- [ ] 2. Put the sample netlists into the zip build and write `samples/README.txt`
  - _Requirements: 3.1_
- [ ] 3. Update `docs/devpost.md` and the README to the current features and Kiro usage
  - _Requirements: 4.1, 4.2, 4.3_
- [ ] 4. Full tests and type check; build the desktop packages
  - _Requirements: 3.2_
- [ ] 5. Commit and push; make the repository public; set the homepage
  - _Requirements: 2.1, 2.3_
- [ ] 6. Enable GitHub Pages, run the Pages workflow, check the web demo
  - _Requirements: 2.2_
- [ ] 7. Create release v0.1.0 with the exe, the zip and `sample-netlists.zip`; check the downloads
  - _Requirements: 3.2, 3.3_
- [ ] 8. Check every link; update HANDOFF; mark the tasks done
  - _Requirements: 4.2_

## Notes
- Task 5 cannot be undone in a meaningful way: the history becomes public. Task 1 must pass first.

## Task Dependency Graph
```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2", "3"] },
    { "id": 2, "tasks": ["4"] },
    { "id": 3, "tasks": ["5"] },
    { "id": 4, "tasks": ["6"] },
    { "id": 5, "tasks": ["7"] },
    { "id": 6, "tasks": ["8"] }
  ]
}
```
