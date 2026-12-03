# Design Document: KiCad Adapter

## Overview

The adapter turns a KiCad project into netlist text with `kicad-cli`, then reuses the existing pipeline unchanged: `parseNetlist` (the KiCad parser already reads this format), `generateSpice`, the shared snapshot store, diff and audit. A real KiCad 10 project was exported during design: 0.46 s, 130 KB, and the existing parser read it (73 components, 80 nets).

Why `kicad-cli` and not a schematic parser: turning `.kicad_sch` into connectivity means re-implementing KiCad's netlister (hierarchical sheets, buses, power symbols, label scope, multi-unit symbols). The CLI already does that and is the supported way.

## Architecture

```
watched folder (has *.kicad_pro)
      |
 KicadProjectWatcher --lock files / idle timer / startup / manual--> trigger
      |                                                                 |
      |                                          KicadAdapter.exportNetlist(cli, root.kicad_sch)
      |                                                   |  (execFile, no shell, temp dir, timeout)
      |                                          normalizeKicadNetlist (drops the date line)
      v                                                   v
 SnapshotStore.addVersion(rootSchPath, text)  <------------+
```

Modules:

- `src/node/kicadCli.ts`: `findKicadCli`, `checkKicadCli`, `exportKicadNetlist`, `normalizeKicadNetlist`, error codes. Pure functions take injected `exists`, `readDir`, `run` so tests need no KiCad.
- `src/node/kicadProject.ts`: `KicadProjectWatcher`, which owns the trigger logic of one project.
- `src/main/main.ts`: creates a watcher for every watched folder that contains a `.kicad_pro`; IPC for status, choosing the CLI path, check, and "back up now".
- `src/core/rules.ts`: KiCad net-name handling (`unconnected-(`, leading `/`).
- Renderer: KiCad section in settings, project list in the timeline pane, gear button.

## Components and interfaces

```typescript
type KicadErrorCode = 'NOT_FOUND' | 'NOT_EXECUTABLE' | 'TOO_OLD' | 'TIMEOUT' | 'EXPORT_FAILED' | 'EMPTY_OUTPUT' | 'NO_SCHEMATIC';
interface KicadError { code: KicadErrorCode; message: string }
type KicadResult<T> = { ok: true; value: T } | { ok: false; error: KicadError };

interface KicadCliInfo { path: string; version: string; source: 'setting' | 'path' | 'installed' }
findKicadCli(opts: { savedPath?: string | null; env?: NodeJS.ProcessEnv; deps?: FsDeps }): Promise<string | null>
checkKicadCli(path: string, run?: RunFn): Promise<KicadResult<KicadCliInfo>>
exportKicadNetlist(cli: string, schPath: string, opts?: { run?: RunFn; timeoutMs?: number; tempRoot?: string }): Promise<KicadResult<string>>
normalizeKicadNetlist(text: string): string
```

`RunFn(file, args, {timeoutMs}) -> Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean; errno?: string }>` wraps `execFile` with `shell: false`, `windowsHide: true`, a timeout and a size limit on output.

`KicadProjectWatcher` constructor takes the project folder, the root schematic path, an `exportFn` (returns netlist text or an error), a `sink` (`addVersion`), timing options (`idleMs`, `lockPollMs`) and callbacks (`onState`, `onVersion`, `onSkipped`, `onError`). Methods: `start()`, `snapshotNow()`, `stop()`, `state`.

### Project state

`open` (a Lock_File exists and a KiCad process runs), `closed`, `exporting`, `error` (last export failed). Transitions: lock appears -> `open`; last lock disappears -> `exporting` -> `closed`; startup without locks -> `exporting` -> `closed`; stale locks (no KiCad process) -> treated as closed.

### Triggers

1. Lock_File gone (chokidar `unlink` of `*.kicad_{sch,pcb,pro}.lck`, with or without a leading `~`): when no other lock remains, export.
2. Startup: after the first scan, if no lock exists, export once.
3. Idle: each change of a `.kicad_sch` file re-arms a timer of `idleMs` (default 10 minutes); when it fires, export.
4. Manual: `snapshotNow()`.
5. Stale locks: at startup and when the idle timer fires, if locks exist and no KiCad process is running (`tasklist`, no shell), treat as closed. An export never runs twice at once (a single in-flight promise).

### Normalization

The exported netlist contains `(date "2026-12-03T22:20:44")`, which differs between two exports of the same design (verified: the only differing line). `normalizeKicadNetlist` replaces it with `(date "")`. The `(source ...)` path stays: it is stable for one project.

## KiCad net names (core)

`isAutoNet` also matches `unconnected-(`; names starting with `/` are classified by the part after the last `/` in `isPowerNet` and `isGroundNet`. These are the two issues found by auditing the real project (a flood of "floating pin" warnings on `unconnected-(...)` nets, and `/VBUS`, `/VBAT` ignored by the power rules).

## Error handling

| Situation | Code | Message gives |
|---|---|---|
| No candidate | `NOT_FOUND` | where was searched, how to pick the file |
| `EACCES`, `EPERM`, `UNKNOWN` on spawn | `NOT_EXECUTABLE` | file name, hint about security software and permissions |
| `sch export netlist` unknown | `TOO_OLD` | the version found, KiCad 7 or newer needed |
| Over 60 s | `TIMEOUT` | the file that was exported |
| Exit code not 0 | `EXPORT_FAILED` | first lines of stderr |
| Empty or missing output | `EMPTY_OUTPUT` | |

No error stops the app. The temp directory is removed in `finally`.

## Security

- `execFile` with an argument array and `shell: false`; the only program ever started is the `kicad-cli` that was found or chosen by the user (plus `tasklist` for the process check).
- Input paths come from watched folders the user added; they are passed as arguments, never interpolated into a command string.
- Output size is limited; the temp directory is created with `mkdtemp`.
- The renderer can only ask for status, a file picker and "back up now"; it never passes a program path that was not chosen through the picker.

## Testing strategy

- Unit tests with injected `exists`, `readDir` and `run`: discovery order, version parsing, every error code, temp directory cleanup, normalization, argument list (no shell).
- `KicadProjectWatcher` tests in a temp folder with a fake `exportFn`: lock removal, startup export, idle export, manual, no concurrent exports, stale lock handling, duplicate result.
- Core tests: `unconnected-(` and `/` names in `isAutoNet`, `isPowerNet`, `isGroundNet`, SPICE and audit.
- A real-world test that runs only when a `kicad-cli` and `local-test/kicad-esp/esp.kicad_sch` exist: export, parse, audit without `unconnected-` warnings, `/VBUS` seen as a power net.

## Open points

- The Lock_File name (`design.kicad_sch.lck`, older versions with a leading `~`) comes from KiCad forum posts and has not been observed on this machine; the process check is the second signal, and manual and idle triggers do not depend on it. To be confirmed by opening the project once.