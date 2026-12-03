# Design Document: JLC EDA Adapter

## Overview
Two Node-only modules, wired into the Electron main process exactly like the KiCad adapter.
- `src/node/jlcCli.ts`: find, check and drive the client.
- `src/node/jlcProject.ts`: find projects in a folder and follow one project.

## Evidence (measured on JLC EDA Pro 4.1.123, Windows)
- `lceda-pro --help` prints the version in its first line (`JLCEDA Pro 4.1.123.<hash>`) and the commands `open`, `invoke`, `session`, `doctor`, `stop`.
- `doctor` returns `connected:false` when no client runs and `connected:true` otherwise.
- `open --path <file> --headless true` starts the client in the background and returns `{"ok":true,"value":{"sessionId":...}}`. Standard output starts with a blank line, so it is trimmed before `JSON.parse`.
- `invoke --session <id> --code-file <js>` runs JavaScript in the editor. `ok:true` only means the code ran; the code throws when the result is wrong.
- `eda.sch_ManufactureData.getNetlistFile(name, 'Protel2')` returns undefined until a schematic page is open (`eda.dmt_EditorControl.openDocument(pageUuid)`). After that it returns a `File` whose `text()` is a `PROTEL NETLIST 2.0` document. Sample: 122 primitives, 70 components, 50 KB, parsed by the existing Protel parser.
- `stop` ends the client and all sessions. It would also end the user's own editor, so it is called only when this app started the client.
- The installer is an Inno Setup program. The uninstall registry key (`HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\{...}_is1`) holds `InstallLocation` and `Inno Setup: App Path`. The file association keys hold no program path.
- The client is not on `PATH` by default; the default folder is chosen by the user at install time (here `D:\lceda-pro`).

## Finding the client (any computer)
1. Saved path from the settings.
2. `PATH`.
3. Registry: `reg query <hive>\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall /s /v InstallLocation` (and `/v "Inno Setup: App Path"`) for HKLM 64-bit, HKLM 32-bit and HKCU. The output is decoded as UTF-8, or GBK when that fails. A path that cannot be decoded simply fails the existence check and the next source is tried.
4. Folder scan: names containing `lceda`, `easyeda` or `jlc` under Program Files, Program Files (x86), `%LOCALAPPDATA%\Programs`, and the root of every drive.
5. Otherwise `NOT_FOUND`; the user picks the file.

## Export sequence
`doctor` (refuse when connected) → copy project to a temp directory (ASCII directory name) → `open --headless` → `invoke` the fixed script → `session close --destroy` → `session list`, then `stop` unless a user session exists → delete the temp directory. A module-level queue allows one export at a time.

The script (fixed text, no user data inside) polls inside the editor, because the project is still loading when `open` returns (measured: about 15 s):
```
page: poll eda.dmt_Schematic.getAllSchematicsInfo() every 0.5 s, up to 60 s, take the first page of the first schematic
await eda.dmt_EditorControl.openDocument(page.uuid)
file: poll eda.sch_ManufactureData.getNetlistFile('netlist', 'Protel2') every 0.5 s, up to 20 s
return await file.text()
```
Measured on one machine: one export takes 30 to 40 s (about 1 s of process start per command, 7 s for `open`, 15 s for loading). The start of the watcher does not wait for the first export.

## Project watcher
A poll every 30 s plus a file watcher. State: `pending` (needs an export), `lastChange`. A tick exports when `pending`, the client is not running, the file has been quiet for 5 s and no export is running. While the client runs the state is `open`.

## Error handling
Codes as in the requirements. `NOT_FOUND` and `NOT_EXECUTABLE` clear the cached client so the next export searches again.

## Testing
Unit tests with an injected run function (fake client), injected registry output and file system; a real-world test that skips when no client is installed (exports the project given by the environment variable or the sample projects in Documents).

## Open points
- `.eprj3` folder projects: logic is covered by unit tests; not tried against a real `.eprj3` project.
- Projects with several schematics export only the first.
- Export while the user's editor is open is not attempted.