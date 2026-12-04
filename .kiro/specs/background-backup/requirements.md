# Requirements Document

Feature: Background backup (start at login, tray, daily JLC EDA backup, several schematics per JLC EDA project)

## Introduction
Backups only happen while SPICE Rewind runs, and JLC EDA projects were only backed up after the editor was closed. This feature keeps the app running in the background (start at login, tray icon, closing the window keeps it in the tray), adds a daily backup of every JLC EDA project at 23:59 that also runs while the editor is open, and exports every schematic of a JLC EDA project instead of only the first.

## Glossary
- **Tray**: the icon of the app in the Windows notification area.
- **Daily_Backup**: the export of every followed JLC EDA project at 23:59 local time.
- **Login_Item**: the per-user Windows start-up entry that starts the app at login.

## Requirements

### Requirement 1: Start at login
**User Story:** As an engineer, I want backups without remembering to start the app.

#### Acceptance Criteria
1. THE General settings group SHALL offer "start at login", off by default.
2. WHEN it is switched on, THE app SHALL register a Login_Item for the current user (no administrator rights) that starts the exe itself (for the portable build: the portable exe, not its temporary unpack folder) with the argument `--hidden`.
3. WHEN the app is started with `--hidden`, THE app SHALL start watching without showing its window.
4. THE setting SHALL show the state of the Login_Item as Windows reports it.

### Requirement 2: Tray
**User Story:** As an engineer, I want the app to keep watching after I close its window.

#### Acceptance Criteria
1. THE app SHALL show a Tray icon; a click SHALL show the window; its menu SHALL offer "show window" and "quit" in the UI language.
2. THE General settings group SHALL offer "keep running in the tray when the window is closed", on by default. WHEN it is on, closing the window SHALL hide it and keep watching; the first time this happens in a session, THE app SHALL say so in a notification.
3. Only "quit" in the Tray menu (or closing with the option off) SHALL end the app, after the watchers have been stopped.
4. A second start of the app SHALL show the window of the running instance instead of starting a second instance.

### Requirement 3: Daily JLC EDA backup
**User Story:** As an engineer who keeps JLC EDA open all day, I want at least one backup per day.

#### Acceptance Criteria
1. THE Daily_Backup SHALL always be on; there is no setting for it. The JLC EDA settings text SHALL mention it.
2. WHEN the local time reaches 23:59 and the Daily_Backup has not run that day, THE app SHALL export every followed JLC EDA project once.
3. THE Daily_Backup SHALL work on a temporary copy of the saved project file in its own hidden editor window, SHALL NOT touch the user's windows, and SHALL NOT stop the client when the client was already running.
4. Changes not yet saved in the editor are not part of the backup.
5. IF the computer is asleep or the app is not running at 23:59, THEN that day's Daily_Backup is skipped.

### Requirement 4: Several schematics in one JLC EDA project
**User Story:** As an engineer, I want every schematic of a project backed up, not only the first.

#### Acceptance Criteria
1. THE export SHALL produce one Protel netlist per schematic of the project, in the order the client lists them.
2. WHEN a project has more than one schematic, each version's source name SHALL be "<project file> - <schematic name>"; with one schematic it SHALL stay the project file name.
3. IF the netlist of a schematic equals the one of the schematic before it, THEN THE export SHALL wait for the editor to switch documents (up to 5 seconds) before accepting it.
4. THE outcome of one backup SHALL be "created" when any schematic gave a new version, else "parse-error" when any could not be read, else "duplicate".