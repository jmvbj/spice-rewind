# Implementation Plan: SPICE Rewind

## Overview

Implementation language: TypeScript (Node v24.20.0, Vite + React, vitest, fast-check). Tasks are ordered for a demoable product as early as possible within roughly 16 hours:

1. Scaffold, then pure core engine, then CLI tools (tasks 1-10).
2. Web demo (task 11).
3. Electron watcher, snapshot store and timeline (task 13).
4. MCP server and Kiro hook (task 14).
5. Lower-priority extras that can be dropped if time runs out: ASCII view, BOM/encoding extras, EN/中文 toggle, notifications and beep (tasks 16-18).
6. Packaging, deploy and submission material (tasks 19-20).

Environment notes (Windows PowerShell):
- Invoke npm as `npm.cmd` (execution policy blocks `npm.ps1`), for example `npm.cmd install`, `npm.cmd run test -- --run`.
- Run tests in single-run mode (`vitest --run`), never watch mode.
- Electron download may need `$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"`.
- The core (`src/core/`) must import nothing from Node, Electron or the DOM. It returns `Result<T>` values and never throws.

## Tasks

- [x] 1. Project scaffold, repository hygiene and steering files
  - [x] 1.1 Scaffold the project
    - Create `package.json`, `tsconfig.json`, `tsconfig.core.json` (no DOM or Node libs, enforces core purity), `vite.config.ts` and a vitest config.
    - Add dependencies: react, react-dom, vite, typescript, vitest, fast-check. Add `@modelcontextprotocol/sdk`, `zod`, `chokidar`, `electron`, `electron-builder` as dependencies when first needed, after checking `package.json` for existing entries.
    - Create the directory layout from the design (`src/core`, `src/node`, `src/cli`, `src/mcp`, `src/main`, `src/renderer`, `src/web`, `test/unit`, `test/property`, `test/perf`, `test/fixtures`).
    - Add npm scripts `test` (`vitest --run`), `typecheck`, `build:web`.
    - _Requirements: 13.4, 17.1_
  - [x] 1.2 Add LICENSE, .gitignore and sample netlists
    - Create an MIT `LICENSE` at the repository root.
    - Create `.gitignore` covering `node_modules`, `dist`, `release`, `.spicerewind`. It MUST NOT list `/.kiro`.
    - Copy `Netlist_Schematic1_2026-12-03.net` and `Netlist_Schematic1_2026-12-03（1）.net` from the workspace root into `samples/` as version A and version B (for example `samples/versionA.net` and `samples/versionB.net`). Keep the originals and keep bytes unchanged.
    - _Requirements: 13.6, 13.7, 1.8_
  - [x] 1.3 Write steering files
    - Create `.kiro/steering/product.md` (what SPICE Rewind is, no simulation, 1973 card-deck and pipe philosophy), `tech.md` (stack, pure-core rule, `npm.cmd` on Windows, vitest and fast-check), `structure.md` (directory layout and dependency rule) and `hardware-rules.md` (audit rules and default Rule_Table).
    - _Requirements: 13.7_
  - [x] 1.4 Initialize git and make the first commit
    - Run `git init`, stage the scaffold, `LICENSE`, `.gitignore`, `samples/`, `.kiro/` (specs, steering) by name and commit.
    - Verify `git status` shows `.kiro/` tracked.
    - _Requirements: 13.7_

- [x] 2. Core types, format detection and Protel parser
  - [x] 2.1 Create shared core types and utilities
    - In `src/core/types.ts` define `Result<T>`, `EngineError`, `Warning`, `ElectricalType`, `Pin`, `Component`, `Net`, `NetlistModel`.
    - In `src/core/naturalSort.ts` implement Natural_Sort (alphabetic prefix, then integer suffix).
    - In `src/core/rules.ts` define `RuleTable` and `DEFAULT_RULES`, plus ground-net and auto-net helper predicates.
    - _Requirements: 4.2, 6.3, 7.11, 15.1_
  - [x] 2.2 Implement the format detector
    - In `src/core/detect.ts` implement `detectFormat`: strip BOM, return `EMPTY` with message "Netlist is empty" for null, undefined or empty input, detect Protel by the first non-blank line, detect KiCad by `(export` with `(components`, otherwise `UNKNOWN_FORMAT` listing supported formats. Never look at the file extension.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.8_
  - [x] 2.3 Implement the Protel parser
    - In `src/core/parseProtel.ts` implement `parseProtel` as a line state machine: normalize BOM and CRLF/LF, parse Component_Blocks (DESIGNATOR, FOOTPRINT, PARTTYPE, DESCRIPTION, key/value pairs until `*`, then `]`) and Net_Blocks (name, pin lines `U2-26 RP2354A-RUN Passive`), preserve non-ASCII text, take `value` from `Value` then `Name`.
    - Return `UNCLOSED_BLOCK` with block type and start line, and a warning for pins whose designator has no component block.
    - Inspect the real sample files in `samples/` first to confirm the structure.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7_
  - [x] 2.4 Add sample-file parse tests
    - In `test/unit/samples.test.ts` parse both files in `samples/` and assert no error, 72 components and 43 nets for version A, and 71 components for version B.
    - _Requirements: 1.8, 17.1_
  - [ ]* 2.5 Write unit tests for detector and Protel parser
    - Cover BOM, CRLF and LF, CJK property values, empty/null input, unknown format, unclosed block with line number, dangling pin warning.
    - _Requirements: 1.2, 1.4, 1.5, 1.6, 1.7, 3.4, 3.5, 3.8, 17.1_

- [x] 3. KiCad parser and parse entry point
  - [x] 3.1 Implement the KiCad parser
    - In `src/core/parseKicad.ts` implement an S-expression tokenizer and reader and map `comp` and `net` nodes into `NetlistModel` (reference, value, footprint, libsource, nodes). Return `UNBALANCED_PARENS` with a line number on failure.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_
  - [x] 3.2 Implement the parse entry point
    - In `src/core/parse.ts` implement `parseNetlist(input, sourceName)` that runs `detectFormat` then dispatches to the matching parser. Null or undefined input returns an error value.
    - _Requirements: 3.1, 3.8, 15.1_
  - [ ]* 3.3 Write unit tests for the KiCad parser and `parseNetlist`
    - Use a small inline KiCad fixture in `test/fixtures/`; cover unbalanced parentheses and model-shape parity with Protel output.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 17.1_

- [x] 4. Canonical SPICE generation
  - [x] 4.1 Implement the SPICE generator
    - In `src/core/generateSpice.ts` implement `generateSpice(model)`: `*` header (source, format, component count, net count), one line per component sorted with Natural_Sort, nets in ascending numeric pin order, ground nets to `0`, `NC_<Designator>_<PinId>` for unconnected pins, whitespace in net, value and footprint replaced with `_`. Derive all ordering from content.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.7, 4.8, 15.2_
  - [x] 4.2 Create the shared fast-check arbitrary
    - In `test/property/arbitraries.ts` create generators for random `NetlistModel` values (components, nets, pins, ground, auto and power nets, whitespace in names) plus helpers to shuffle ordering and to apply an injective designator renaming.
    - _Requirements: 17.2, 17.3, 17.4, 17.5_
  - [x] 4.7 Implement the Canonical_SPICE reader
    - In `src/core/parseSpice.ts` implement `parseSpice(text)` that reads Canonical_SPICE back into a `NetlistModel` (used by `spiceaudit` stdin input and the reparse property). Detect it in `parse.ts` via the `*` header, and keep `detectFormat` behavior for Protel and KiCad unchanged.
    - _Requirements: 4.6, 10.4_
  - [ ]* 4.3 Write property test for ordering independence
    - **Property 1: SPICE generation is order-independent**
    - **Validates: Requirements 4.4**
  - [ ]* 4.4 Write property test for reparse idempotence
    - **Property 2: SPICE generation is idempotent under reparse**
    - **Validates: Requirements 4.6**
  - [ ]* 4.5 Write property test for ground collapse
    - **Property 3: Ground nets collapse to node 0**
    - **Validates: Requirements 4.3**
  - [ ]* 4.6 Write property test for single-token fields
    - **Property 4: Every emitted field is a single token**
    - **Validates: Requirements 4.8**

- [x] 5. Diff engine
  - [x] 5.1 Implement the diff engine
    - In `src/core/diff.ts` implement `diffModels(a, b, mode)` with Designator_Mode and Topology_Mode, Component_Signature with pin-set identity for Auto_Nets, added, removed, rewired (`R13 pin 1: IO1 -> NET`), changed value or footprint, and `touchedNets`. Add a text formatter for the Diff_Report. Handle zero-component models.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.11, 15.2_
  - [x] 5.2 Add sample diff test for IO1 and R13
    - In `test/unit/samples.diff.test.ts` diff sample version A against version B and assert component `R13` is removed and net `IO1` loses pin `R13-1` (leaving `U2-3` and `U4-1`).
    - _Requirements: 6.12, 17.6_
  - [ ]* 5.3 Write property test for self-diff
    - **Property 5: Diff of a model with itself is empty**
    - **Validates: Requirements 6.8**
  - [ ]* 5.4 Write property test for diff symmetry
    - **Property 6: Diff is symmetric under input swap**
    - **Validates: Requirements 6.9**
  - [ ]* 5.5 Write property test for topology rename invariance
    - **Property 7: Topology mode is invariant under consistent renaming**
    - **Validates: Requirements 6.2, 6.10**

- [x] 6. Audit engine
  - [x] 6.1 Implement connectivity and value rules
    - In `src/core/audit.ts` implement `AuditFinding`, `audit(model, rules, changedNets?)`, resistor value parsing (`k`, `M`, `R`, `u`, `n`, `p` suffixes) and rules: floating pins, single-ended two-pin passives, value/footprint mismatch, unparseable resistor value (info, skips value rules).
    - _Requirements: 7.1, 7.2, 7.8, 7.9_
  - [x] 6.2 Implement power and bus rules
    - In `src/core/audit.ts` add I²C pull-up check for `SDA`/`SCL` nets, decoupling capacitor count (info) and minimum (warn), power-to-ground short (error), and resistor divider voltage (info). Read all thresholds and power patterns from the Rule_Table.
    - _Requirements: 7.3, 7.4, 7.5, 7.6, 7.7, 7.11_
  - [x] 6.3 Implement changed-nets filter and sorting
    - In `src/core/audit.ts` filter findings to those touching `changedNets` when supplied, and sort by severity (error, warn, info) then rule id. Add a text formatter for findings.
    - _Requirements: 7.10, 7.12_
  - [ ]* 6.4 Write property test for sorted findings
    - **Property 8: Audit findings are sorted**
    - **Validates: Requirements 7.12**
  - [ ]* 6.5 Write property test for the changed-nets filter
    - **Property 9: Changed-nets filter never widens results**
    - **Validates: Requirements 7.10**
  - [ ]* 6.6 Write unit tests for audit rules
    - Cover each rule with a passing and failing example, including the sample files and unparseable values.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 17.1_

- [x] 7. AI review pack builder
  - [x] 7.1 Implement the AI pack builder
    - In `src/core/aiPack.ts` implement `buildAiPack` joining, in order, review rules text, diff report, audit findings, canonical SPICE and ASCII view. When no diff exists, replace the diff section with a line stating no earlier version exists. The ASCII view input is an optional string (empty placeholder until task 16). Add a unit test in `test/unit/aiPack.test.ts`.
    - _Requirements: 8.2, 8.5_

- [x] 8. CLI tools
  - [x] 8.1 Implement `eda2spice`
    - In `src/cli/eda2spice.ts` read a file argument or stdin, write only Canonical_SPICE to stdout, errors to stderr with a non-zero exit code. Add `bin` entries in `package.json` and a shared `src/cli/io.ts` helper.
    - _Requirements: 10.1, 10.5, 10.7_
  - [x] 8.2 Implement `spicediff`
    - In `src/cli/spicediff.ts` accept two file arguments and `--mode topology` (default designator), write the Diff_Report to stdout.
    - _Requirements: 10.2, 10.3, 10.5, 10.7_
  - [x] 8.3 Implement `spiceaudit`
    - In `src/cli/spiceaudit.ts` accept a netlist or Canonical_SPICE on stdin or as a file argument, write findings to stdout and exit with code 2 when any error-severity finding exists.
    - _Requirements: 10.4, 10.5, 10.6, 10.7_
  - [ ]* 8.4 Write CLI tests
    - In `test/unit/cli.test.ts` run each tool against `samples/` and verify stdout content, stderr and exit codes, and a pipe `eda2spice | spiceaudit`.
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7_

- [x] 9. Checkpoint - Core engine and CLI demoable
  - Ensure all tests pass, ask the user if questions arise.

- [x] 10. Performance test
  - [x] 10.1 Add the 4500-line performance test
    - In `test/perf/perf.test.ts` generate a Protel netlist of about 4500 lines (for example by repeating blocks from the sample with renamed designators), run parse, generate, diff and audit, and assert the combined time is under 1000 ms.
    - _Requirements: 16.1, 17.7_

- [x] 11. Web demo (React UI, amber CRT)
  - [x] 11.1 Build the three-pane shell and CRT styling
    - Create `src/web/index.html`, `src/web/main.tsx`, `src/renderer/App.tsx`, `src/renderer/panes/` (timeline left, diff center, SPICE/audit/AI pack right) and `src/renderer/styles/crt.css`: monospace amber-on-dark, scanline overlay, text glow, a "reduced effects" toggle, distinct colors for error, warn, info and for added, removed, rewired lines.
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5, 14.6_
  - [x] 11.2 Wire file drop to the core
    - In `src/web/` accept two dropped netlist files, run `parseNetlist`, `generateSpice`, `diffModels` and `audit` in the browser with no network calls, and render the Diff_Report, Canonical_SPICE and findings. Show errors from `Result` values in the UI.
    - _Requirements: 13.1, 13.2, 15.1_
  - [x] 11.3 Add bundled samples and the AI pack button
    - Bundle `samples/` into `src/web/samples/`, add a "Load samples" control, and add "Copy AI review pack" using the browser clipboard API, showing the character count on success and a selectable text area plus error message on failure.
    - _Requirements: 13.3, 8.1, 8.3, 8.4, 8.6_
  - [x] 11.4 Add diff mode and changed-nets-only controls
    - Add a Designator/Topology mode toggle and a "changed nets only" audit toggle that passes `touchedNets` to `audit`.
    - _Requirements: 6.1, 6.2, 6.11, 7.10_
  - [ ]* 11.5 Write UI smoke tests
    - Add vitest tests for the processing hook or controller that backs the UI (parse, diff and audit on both samples; failure path for a bad file).
    - _Requirements: 13.2, 15.1_

- [x] 12. Checkpoint - Web demo works end to end
  - Ensure all tests pass, ask the user if questions arise.

- [x] 13. Electron desktop app: snapshot store, watcher and timeline
  - [x] 13.1 Implement the snapshot store
    - In `src/node/snapshotStore.ts` implement `.spicerewind/` with `index.json` and `NNNN-<sourceName>.json` files (timestamp, source name, hash, sequence, spice, model). Write to a temp file then `rename`, skip hash-equal snapshots, skip invalid JSON files with a named warning, and surface the directory path plus system error on write failure.
    - _Requirements: 5.3, 5.4, 5.5, 5.6, 5.7, 5.11, 15.3, 15.5, 15.6_
  - [x] 13.2 Implement the folder watcher
    - In `src/node/watcher.ts` wrap `chokidar` for `*.net` with `awaitWriteFinish` (about 500 ms), a read retry of 5 times at 200 ms for locked files, and a `close()` that releases all watchers and pending timers.
    - _Requirements: 5.1, 5.2, 5.10, 3.6, 3.7, 15.4_
  - [x] 13.3 Implement the worker thread
    - In `src/node/worker.ts` run parse, generate, diff and audit in a `worker_thread` so the renderer stays responsive.
    - _Requirements: 16.2_
  - [x] 13.4 Implement Electron main process and preload
    - In `src/main/main.ts` and `src/main/preload.ts` create the window (`contextIsolation: true`, `nodeIntegration: false`), folder selection, IPC to the worker, store and watcher, persisted settings (folder, reduced effects), and graceful quit (close watcher, cancel timers, finish pending write). A parse failure shows an error and keeps existing snapshots.
    - _Requirements: 5.3, 5.9, 5.10, 15.4, 15.6_
  - [x] 13.5 Connect the renderer to the Version_Timeline
    - In `src/renderer/` show the timeline (sequence, timestamp, source name, component and net counts), load existing snapshots at startup, and on selecting two snapshots show their Diff_Report, SPICE and findings. Reuse the web UI components.
    - _Requirements: 5.6, 5.7, 5.8, 14.1_
  - [x] 13.6 Add Review_Report export and desktop clipboard handling
    - Implement "Export report" writing Markdown (snapshot identifiers, Diff_Report, findings, ASCII view if available) to a user-chosen path, showing path plus system error on failure. Wire "Copy AI review pack" through the Electron clipboard with the same success and failure behavior as the web.
    - _Requirements: 8.1, 8.3, 8.4, 18.3, 18.4, 18.5_
  - [ ]* 13.7 Write unit tests for store and watcher
    - Use a temp directory or mocks: hash skip, atomic rename, corrupt-file skip with warning, watcher `close()` and debounce.
    - _Requirements: 5.2, 5.4, 5.10, 15.3, 15.5_

- [x] 14. MCP server and Kiro hook
  - [x] 14.1 Implement the MCP server
    - In `src/mcp/server.ts` use `McpServer` and `StdioServerTransport` to register `get_latest_spice`, `get_diff` (mode and optional sequence numbers, default two latest) and `run_audit` with Zod schemas. Read the store path from a CLI argument or an environment variable. Return `isError` results for a missing or empty store (naming the directory) and for unknown sequence numbers (listing available ones). Check the installed SDK version's API before coding.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.9_
  - [x] 14.2 Add the Kiro save hook
    - Create `.kiro/hooks/` JSON hook that runs `eda2spice` and `spiceaudit` when a `.net` file is saved (PostFileSave, matcher for `.net`).
    - _Requirements: 18.1, 18.2_
  - [x] 14.3 Register the MCP server for Kiro
    - Create `.kiro/settings/mcp.json` pointing at the built MCP server with the store path argument, using `npx`/`node` commands valid on Windows.
    - _Requirements: 9.1, 9.9_
  - [ ]* 14.4 Write MCP tool tests
    - Call the tool handlers directly against a temp store: success, empty store error, unknown sequence error.
    - _Requirements: 9.3, 9.4, 9.5, 9.6, 9.7, 9.8_

- [x] 15. Checkpoint - Desktop app, MCP and hook work
  - Ensure all tests pass, ask the user if questions arise.

- [x] 16. Lower priority: ASCII view and encoding extras (droppable)
  - [x] 16.1 Implement the ASCII view builder
    - In `src/core/asciiView.ts` implement `buildAsciiView(model, selection)`: depth-2 tree for a component or net center, first 10 pins in Natural_Sort order plus an omitted-count line for ground or power nets over 10 pins, `NOT_FOUND` error naming a missing selection, printable ASCII only.
    - _Requirements: 19.1, 19.2, 19.3, 19.4, 19.5, 19.6_
  - [ ]* 16.2 Write property test for ASCII output
    - **Property 10: ASCII view uses only printable ASCII**
    - **Validates: Requirements 19.6**
  - [x] 16.3 Wire the ASCII view into the UI and outputs
    - Add component and net selection to the right pane and pass the ASCII view into `buildAiPack` and the Review_Report in the web and desktop UIs.
    - _Requirements: 8.2, 18.4, 19.1_
  - [ ]* 16.4 Write BOM and encoding edge-case tests
    - Add tests for UTF-8 BOM on Protel and KiCad input, mixed CRLF and LF, and CJK designator or property text across parse, generate and diff.
    - _Requirements: 1.2, 1.4, 1.5, 3.1_

- [ ] 17. Lower priority: bilingual UI (droppable)
  - [x] 17.1 Add the i18n layer
    - In `src/renderer/i18n/` add English and Chinese dictionaries, a `t(key)` helper with English fallback for missing keys, and a language toggle control that switches all labels without restart. Default to English.
    - _Requirements: 12.1, 12.2, 12.5_
  - [x] 17.2 Persist the language and apply it to web and desktop
    - Persist the language (desktop settings file, web `localStorage`) and apply it on next launch in both builds.
    - _Requirements: 12.3, 12.4_

- [x] 18. Lower priority: notifications and beep (droppable)
  - [x] 18.1 Add new-version notification and CRT beep
    - In `src/main/notify.ts` show a Windows notification with the sequence number and changed component count when a snapshot is created, play a short beep unless sound is disabled in settings, and on notification rejection log the error and show the text in-window.
    - _Requirements: 11.1, 11.2, 11.3, 11.4_

- [x] 19. Packaging
  - [x] 19.1 Configure the portable Windows executable
    - Create `electron-builder.yml` for a portable Windows `.exe` and add a `build:desktop` script. Set `ELECTRON_MIRROR` in the documented command when needed. No code signing.
    - _Requirements: 13.5_
  - [x] 19.2 Configure the static web build for GitHub Pages
    - Set the Vite `base` and add a `build:web` script producing a static bundle that includes the bundled samples.
    - _Requirements: 13.4_

- [x] 20. Documentation, deploy and submission material
  - [x] 20.1 Write the README
    - Create English `README.md`: what the product is and is not, install and run, CLI usage with pipes, MCP setup, Windows SmartScreen instructions ("More info" then "Run anyway") for the unsigned portable exe, and how Kiro specs, steering, hooks and MCP were used to build it. Link `.kiro/specs/spice-rewind/`.
    - _Requirements: 13.5, 13.7_
  - [x] 20.2 Add GitHub Pages deploy and Release automation
    - Create `.github/workflows/pages.yml` that builds and deploys the web demo to GitHub Pages, and `docs/release.md` plus a `scripts/release.ps1` that builds the portable exe and runs `gh release create` with the exe attached.
    - _Requirements: 13.4, 13.5_
  - [x] 20.3 Write the demo video script and Devpost text
    - Create `docs/demo-script.md` (a timed 3-minute script: problem, drop two samples, IO1/R13 diff, audit, copy AI pack, Kiro MCP review, close) and `docs/devpost.md` (inspiration, what it does, how it was built with Kiro, challenges, accomplishments, what's next, Resurrection category fit).
    - _Requirements: 13.3_

- [x] 21. Desktop window chrome polish (amber CRT title bar)
  - [x] 21.1 Replace the default Electron title bar and menu
    - In `src/main/main.ts` remove the default application menu with `Menu.setApplicationMenu(null)`. Keep essential shortcuts working: Ctrl+R reload only in dev, Ctrl+Shift+I devtools only when the app is not packaged, and copy/paste/cut/select-all in inputs through a minimal role-based context menu or edit roles without a visible menu bar.
    - Create the `BrowserWindow` with `titleBarStyle: 'hidden'` and `titleBarOverlay` set to the CRT colors (`color: '#0b0702'`, `symbolColor: '#ffb000'`, `height` equal to the renderer header height), so minimize, maximize and close remain native Windows caption buttons.
    - In the renderer, make the header a drag region (`-webkit-app-region: drag`) and set interactive controls inside it to `no-drag`. Reserve right-side space for the caption buttons in desktop mode only (for example via a `desktop` class or `env(titlebar-area-width)`); the web build stays unchanged.
    - _Requirements: 14.1_
  - [x] 21.2 Add an app icon
    - Create a small Node script (for example `scripts/makeIcon.mjs`) with no new dependencies that generates an amber CRT-style icon (a phosphor "SR" or waveform on black) as `build/icon.png` (512x512) and a multi-size `build/icon.ico`. Add the script to `package.json` only as an npm script, and commit the generated files.
    - Use the icon for the `BrowserWindow` (`icon` option in `src/main/main.ts`) and in `electron-builder.yml` (`win.icon: build/icon.ico`); make sure the `build/` directory is included in packaging as needed.
    - _Requirements: 13.4_

- [ ] 22. Handoff documentation and transfer package
  - [-] 22.1 Write the handoff guide `docs/HANDOFF.md`
    - Chinese prose (identifiers, commands, paths in English) for an AI agent on a new machine: project overview and deadline; progress per top-level task and real test count; remaining work (publish via scripts/publish.ps1 and scripts/release.ps1 after user confirmation, screenshot, video, Devpost); architecture and logic per module (core purity, Result<T>, data flow, diff modes and topology signature, audit rule table, snapshot store and folder-level dedupe, watcher, Electron main/preload/IPC/worker/asarUnpack, renderer state, i18n, settings, notifications, title bar, web demo, CLI exit codes, MCP tools, Kiro hook); sample data and expected results; new-machine environment setup (Node 24, Git, GitHub CLI, Kiro, mirrors, npm.cmd, scripts); manual config (absolute paths in .kiro/settings/mcp.json, user-level agent-rules.md); known limitations; collaboration rules; transfer package contents. Base every statement on files read; mark uncertainty as 【推测/需验证】. Commit it with any modified tracked spec files.
    - _Requirements: 13.6_
  - [ ] 22.2 Build and verify the transfer zip
    - Create `d:\kiro黑客松-transfer.zip` outside the repo containing the whole project folder including hidden `.git`, `.kiro`, `.github`, ignored files and `release\*.exe`, excluding only `node_modules/` and `dist/`, plus `_transfer/agent-rules.md` copied from the user-level steering file. Use a tool that preserves UTF-8 names and hidden files (not PowerShell 5.1 Compress-Archive). Verify by test-extracting to a temp dir: file count and bytes match, key files present with correct names, `git status` and `git log` work in the extracted repo.
    - _Requirements: 13.6_

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP.
- Tasks 16-18 are lowest priority. Drop them first if time runs out. Task 7.1 and the UI already treat the ASCII view as optional input.
- Each task references specific requirements for traceability.
- Checkpoints ensure incremental validation. Property tests validate universal correctness properties from the design. Unit tests validate specific examples and edge cases.
- Task 4.7 (Canonical_SPICE reader) supports Requirement 4.6 and 10.4. The design implies it but does not list it as a separate component.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3"] },
    { "id": 2, "tasks": ["1.4"] },
    { "id": 3, "tasks": ["2.1"] },
    { "id": 4, "tasks": ["2.2", "2.3", "3.1", "4.1", "5.1", "6.1", "7.1"] },
    { "id": 5, "tasks": ["2.4", "2.5", "3.2", "4.2", "4.7", "6.2"] },
    { "id": 6, "tasks": ["3.3", "4.3", "4.4", "4.5", "4.6", "5.2", "5.3", "5.4", "5.5", "6.3"] },
    { "id": 7, "tasks": ["6.4", "6.5", "6.6", "8.1", "8.2", "8.3", "10.1"] },
    { "id": 8, "tasks": ["8.4"] },
    { "id": 9, "tasks": ["9"] },
    { "id": 10, "tasks": ["11.1"] },
    { "id": 11, "tasks": ["11.2"] },
    { "id": 12, "tasks": ["11.3"] },
    { "id": 13, "tasks": ["11.4"] },
    { "id": 14, "tasks": ["11.5"] },
    { "id": 15, "tasks": ["12"] },
    { "id": 16, "tasks": ["13.1", "13.3"] },
    { "id": 17, "tasks": ["13.2"] },
    { "id": 18, "tasks": ["13.4"] },
    { "id": 19, "tasks": ["13.5"] },
    { "id": 20, "tasks": ["13.6", "13.7"] },
    { "id": 21, "tasks": ["14.1", "14.2", "14.3"] },
    { "id": 22, "tasks": ["14.4"] },
    { "id": 23, "tasks": ["15"] },
    { "id": 24, "tasks": ["16.1", "16.4"] },
    { "id": 25, "tasks": ["16.2", "16.3"] },
    { "id": 26, "tasks": ["17.1"] },
    { "id": 27, "tasks": ["17.2"] },
    { "id": 28, "tasks": ["18.1"] },
    { "id": 29, "tasks": ["19.1", "19.2"] },
    { "id": 30, "tasks": ["20.1", "20.2", "20.3"] },
    { "id": 31, "tasks": ["21.1"] },
    { "id": 32, "tasks": ["21.2"] },
    { "id": 33, "tasks": ["22.1"] },
    { "id": 34, "tasks": ["22.2"] }
  ]
}
```
