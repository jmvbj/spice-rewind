# Requirements Document: JLC EDA Adapter

## Introduction
SPICE Rewind already reads Protel netlists that the user exports from JLC EDA (嘉立创EDA 专业版) by hand. This feature lets the desktop app read a JLC EDA project directly. It finds the client's built-in command line (`lceda-pro` in mainland China, `easyeda-pro` internationally), opens a copy of the project in a hidden editor window, exports the Protel2 netlist with the official API, and feeds the text into the existing parse, snapshot, diff and audit pipeline.

The adapter never parses the project files itself, never writes into the project folder, and never touches an editor window the user has open. It must work on any computer: the install location is discovered, not assumed, and every failure is reported with a clear message while manual netlist export keeps working.

Out of scope: Altium Designer, the browser edition, macOS and Linux, projects with more than one schematic (only the first schematic of the project is exported).

## Glossary
- **JLC_CLI**: The client executable `lceda-pro.exe` or `easyeda-pro.exe` (version 4.1.70 or newer). The same file starts the GUI and serves the command line.
- **Adapter**: The module that finds JLC_CLI, drives it and returns a netlist text.
- **JLC_Project**: A file `*.eprj`, `*.eprj2` or `*.eprj3` in a watched folder (`*.eprj3` may sit one folder level down).
- **Session**: One editor window of the client, created by `open` and addressed by an id.
- **Project_Watcher**: The component that follows one JLC_Project and decides when to export.
- **Working_Copy**: A temporary copy of the project that the hidden editor opens instead of the original.

## Requirements

### Requirement 1: Find JLC_CLI on any computer
**User Story:** As an engineer, I want the app to find JLC EDA wherever it is installed, so that I configure nothing in the usual case.

#### Acceptance Criteria
1. WHEN a path is saved in the settings and the file exists, THE Adapter SHALL use it before any other candidate.
2. WHEN no saved path exists, THE Adapter SHALL search in this order: the `PATH` variable; the install locations that the installer registered in the Windows uninstall registry (`InstallLocation` and `Inno Setup: App Path`, for the machine in both registry views and for the current user); folders whose name contains `lceda`, `easyeda` or `jlc` directly under Program Files, Program Files (x86), `%LOCALAPPDATA%\Programs` and the root of every drive letter.
3. A candidate counts only when `lceda-pro.exe` or `easyeda-pro.exe` exists in it.
4. IF no candidate is found, THEN THE Adapter SHALL report `NOT_FOUND` and the app SHALL offer a file picker.
5. WHEN a candidate is chosen, THE Adapter SHALL run `--help` with a timeout, read the version from its first line and require version 4.1.70 or newer and the commands `open` and `invoke`; otherwise it SHALL report `TOO_OLD` with the version.

### Requirement 2: Export without side effects
**User Story:** As an engineer, I want the export to leave my project and my open editor untouched.

#### Acceptance Criteria
1. THE Adapter SHALL copy the project to a new temporary directory, open the copy hidden, and delete the temporary directory afterwards. The original project SHALL never be opened or written.
2. THE Adapter SHALL run the program without a shell, hidden, with a fixed argument list, and with a timeout for every call. Paths SHALL be passed with forward slashes.
3. BEFORE opening a session, THE Adapter SHALL run `doctor`; IF the client is already running, THEN it SHALL report `EDITOR_RUNNING` and do nothing else.
4. THE Adapter SHALL open the first page of the first schematic in the session, call `getNetlistFile` with `Protel2`, and return the text. IF the result is empty or does not start with `PROTEL NETLIST`, THEN it SHALL report `EMPTY_OUTPUT`.
5. AFTER the export, successful or not, THE Adapter SHALL close the session it created. It SHALL stop the client only when it started the client itself and no session of the user exists.
6. Only one export SHALL run at a time in the whole app.

### Requirement 3: Triggers
**User Story:** As an engineer, I want a version when I have finished working, without the app disturbing my editor.

#### Acceptance Criteria
1. WHEN the app starts and the client is not running, THE Project_Watcher SHALL export every followed project once.
2. WHEN a project file changes while the client is running, THE Project_Watcher SHALL remember it and export after the client has closed and the file has been quiet for a few seconds.
3. THE Project_Watcher SHALL decide "the client is running" from the process list (`lceda-pro.exe`, `easyeda-pro.exe`); IF the list is unavailable, THEN it SHALL treat the client as running.
4. WHEN the user presses the backup button, THE app SHALL try every project at once; a running client SHALL give `EDITOR_RUNNING`.
5. THE Project_Watcher SHALL NOT retry a failed export in a loop; a new file change re-arms it, except for `EDITOR_RUNNING`, which stays pending.

### Requirement 4: Errors and permissions
**User Story:** As a user on another computer, I want to know exactly why a backup did not happen.

#### Acceptance Criteria
1. THE Adapter SHALL never throw. Failures SHALL be returned as `NOT_FOUND`, `NOT_EXECUTABLE`, `TOO_OLD`, `TIMEOUT`, `EDITOR_RUNNING`, `OPEN_FAILED`, `NO_SCHEMATIC`, `EXPORT_FAILED` or `EMPTY_OUTPUT`, each with a detail text.
2. THE app SHALL need no administrator rights and SHALL show a text per code in English and Chinese.
3. A failed start (no permission, blocked by security software) SHALL be `NOT_EXECUTABLE`, and the next export SHALL look for the program again.

### Requirement 5: Desktop integration
#### Acceptance Criteria
1. The settings SHALL show the client found (path, version, how it was found), the reason when none works, a file picker, "automatic" and "check again".
2. The version timeline SHALL list the JLC projects with their state (open in the editor, closed, exporting, error).
3. A snapshot SHALL be added through the same store as every other version, with the project file name as source.