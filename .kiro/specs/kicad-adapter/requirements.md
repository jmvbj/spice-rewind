# Requirements Document: KiCad Adapter

## Introduction

Until now SPICE Rewind only reads netlist files that the user exports by hand and saves into a watched folder. This feature lets the desktop app read a KiCad project directly: it finds `kicad-cli`, exports the schematic netlist with it, and feeds the result into the existing parse, snapshot, diff and audit pipeline. A snapshot is taken when the KiCad project is closed, not on every save, so the history stays small and meaningful.

The adapter uses only the officially supported command `kicad-cli sch export netlist`. It never parses `.kicad_sch` itself and never writes into the user's project folder. Every failure (KiCad missing, command blocked, too old, timeout) is reported with a clear message and leaves the rest of the app, including manual `.net` export, fully usable.

Out of scope: JLC EDA project files, other EDA tools, reading `.kicad_pcb`, macOS and Linux discovery of KiCad.

## Glossary

- **KiCad_CLI**: The program `kicad-cli` (`kicad-cli.exe` on Windows) shipped with KiCad 7 or newer.
- **Adapter**: The module that finds KiCad_CLI, runs it and returns a netlist text.
- **KiCad_Project**: A watched folder that contains a `.kicad_pro` file. Its root schematic is the `.kicad_sch` file with the same base name.
- **Lock_File**: A file named like `design.kicad_sch.lck` that KiCad creates next to an open design file and removes when it closes.
- **Project_Watcher**: The component that follows one KiCad_Project and decides when to export.
- **Export**: One run of KiCad_CLI that produces a netlist in `kicadsexpr` format.
- **Volatile_Line**: A line of the exported netlist that changes on every export without a design change (the `(date "...")` line).

## Requirements

### Requirement 1: Find KiCad_CLI

**User Story:** As an engineer, I want the app to find KiCad on my computer, wherever it is installed, so that I do not have to configure anything in the usual case.

#### Acceptance Criteria

1. WHEN a path to KiCad_CLI is saved in the settings and the file exists, THE Adapter SHALL use it before any other candidate.
2. WHEN no saved path exists, THE Adapter SHALL search, in this order: the `PATH` environment variable, `KiCad` folders under Program Files, Program Files (x86) and `%LOCALAPPDATA%\Programs`, and `KiCad` folders in the root of every drive letter, preferring the highest version.
3. IF no candidate is found, THEN THE Adapter SHALL report `NOT_FOUND` and the app SHALL offer a file picker to choose `kicad-cli.exe`.
4. WHEN a candidate is chosen, THE Adapter SHALL run `version` and `sch export netlist --help` with a timeout of 10 seconds to learn its version and to confirm that it can export netlists.
5. IF the candidate cannot export netlists (KiCad older than 7), THEN THE Adapter SHALL report `TOO_OLD` with the version it found.

### Requirement 2: Export without side effects

**User Story:** As an engineer, I want the export to leave my project untouched, so that the app can never damage my design files.

#### Acceptance Criteria

1. THE Adapter SHALL run KiCad_CLI with the arguments `sch export netlist --format kicadsexpr -o <file> <root.kicad_sch>` without using a shell.
2. THE Adapter SHALL write the output to a new directory inside the operating system's temporary directory and SHALL delete that directory when the export ends, whether it succeeded or not.
3. THE Adapter SHALL NOT create, modify or delete any file inside the KiCad_Project folder.
4. THE Adapter SHALL stop an export that runs longer than 60 seconds and report `TIMEOUT`.
5. THE Adapter SHALL run with the permissions of the current user and SHALL NOT ask for administrator rights.

### Requirement 3: Recognize KiCad projects

**User Story:** As an engineer, I want a watched folder with a KiCad project to just work, so that I do not have to mark it as a special kind of folder.

#### Acceptance Criteria

1. WHEN a folder that contains a `.kicad_pro` file is watched, THE app SHALL treat it as a KiCad_Project, in addition to the normal watching of `.net` and `.enet` files.
2. WHEN the root schematic `<name>.kicad_sch` does not exist, THE app SHALL report `NO_SCHEMATIC` for that project and SHALL NOT stop watching other files.
3. THE app SHALL ignore KiCad temporary material: files whose name starts with `_autosave-`, files in folders ending in `-backups`, and `fp-info-cache`.

### Requirement 4: When to take a snapshot

**User Story:** As an engineer, I want a snapshot when I am done working, not after every autosave, so that the history stays short.

#### Acceptance Criteria

1. WHEN the last Lock_File of a KiCad_Project disappears, THE Project_Watcher SHALL start an Export and add a snapshot.
2. WHEN the app starts and a KiCad_Project has no Lock_File, THE Project_Watcher SHALL start an Export, so that changes made while the app was closed are captured.
3. WHEN a `.kicad_sch` file of a KiCad_Project has changed and no further change happened for 10 minutes, THE Project_Watcher SHALL start an Export.
4. WHEN the user presses the "back up now" button, THE app SHALL start an Export of every KiCad_Project.
5. WHEN Lock_Files exist but no KiCad process (`kicad`, `eeschema`, `pcbnew`) is running, THE Project_Watcher SHALL treat the project as closed, because KiCad leaves Lock_Files behind after a crash.
6. WHILE a KiCad_Project has a Lock_File and a KiCad process is running, THE Project_Watcher SHALL NOT start an Export except for triggers 3 and 4.
7. THE Project_Watcher SHALL NOT run two Exports of the same project at the same time.

### Requirement 5: No duplicate versions

**User Story:** As an engineer, I want an export without design changes to create no new version.

#### Acceptance Criteria

1. THE Adapter SHALL replace the Volatile_Line with a fixed text before the netlist is stored or hashed.
2. WHEN an Export produces a netlist identical to the latest snapshot of its project after that replacement, THE app SHALL report a duplicate and SHALL NOT create a version.
3. THE snapshot of an Export SHALL use the name of the root schematic as its source name and its folder as its source folder.

### Requirement 6: Errors the user can understand

**User Story:** As an engineer on a different computer, I want a clear message when KiCad cannot be used, so that I know what to do.

#### Acceptance Criteria

1. THE Adapter SHALL return one of these codes with a message: `NOT_FOUND`, `NOT_EXECUTABLE` (the file exists but cannot be started: no permission, blocked by security software), `TOO_OLD`, `TIMEOUT`, `EXPORT_FAILED` (non-zero exit, with the first lines of the error output) and `EMPTY_OUTPUT`.
2. IF KiCad_CLI cannot be started because of missing permission, THEN THE message SHALL name the file and suggest checking security software and choosing another `kicad-cli.exe`.
3. THE app SHALL show the status of KiCad_CLI (path and version, or the error) in the settings, with a button that checks it again.
4. WHEN any Adapter error happens, THE app SHALL keep watching `.net` and `.enet` files and SHALL stay usable.
5. THE app SHALL report each failed Export once per trigger and SHALL NOT retry in a loop.

### Requirement 7: KiCad net names in the core

**User Story:** As an engineer, I want KiCad's own net names to be understood, so that audit results are not full of noise.

#### Acceptance Criteria

1. THE Core_Engine SHALL treat a net whose name starts with `unconnected-(` as an Auto_Net.
2. WHEN a net name starts with `/`, THE Core_Engine SHALL classify it as power or ground by the part of the name after the last `/`, so that `/VBUS` is a Power_Net and `/GND` a Ground_Net.
3. THE Core_Engine SHALL keep the original net name in Canonical_SPICE and in findings, except that Ground_Nets are `0` or `GND` as before.

### Requirement 8: User interface

**User Story:** As an engineer, I want to see what the adapter does and control it from the app.

#### Acceptance Criteria

1. THE settings dialog SHALL have a KiCad section with the status of KiCad_CLI, a button to choose `kicad-cli.exe` and a button to check it again.
2. THE timeline pane SHALL list each KiCad_Project with its state (open, closed, exporting, error) and a "back up now" button.
3. THE settings button in the title bar SHALL be a gear icon without text, placed directly left of the window buttons, with an accessible name.