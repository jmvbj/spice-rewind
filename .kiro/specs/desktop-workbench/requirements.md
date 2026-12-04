# Requirements Document

Feature: Desktop Workbench Extensions (backfilled)

## Introduction
This spec records, after the fact, the desktop features that were built on top of the original `spice-rewind` spec: versions grouped by project, several watched folders sharing one store, version notes, the settings dialog with a colour theme, and the optional AI review. It describes the behaviour as implemented and points to the tests that check it. New work on these features starts from this document.

Out of scope: the adapters (see `kicad-adapter` and `jlceda-adapter`), the web demo theme (the web demo has no theme by design).

## Glossary
- **Store**: the snapshot store `%APPDATA%\spice-rewind\snapshots` (`index.json`, `projects.json`, one file per version).
- **Project**: a group of versions that belong to one design.
- **Main_Chip**: the microcontroller of a netlist, otherwise the chip with the most pins.
- **Identity**: the main-chip key, the keys of the other chips, and the signature (keys of all significant parts).
- **Theme**: a pair of text and background colours applied to the whole desktop UI.
- **Provider**: an AI service preset (OpenAI, Claude, DeepSeek, Kimi, Qwen, GLM, Doubao, Gemini) or a custom OpenAI-compatible URL.

## Requirements

### Requirement 1: Group versions by project
**User Story:** As an engineer, I want versions of the same board grouped together, even when the file names differ.

#### Acceptance Criteria
1. WHEN a version is added, THE Store SHALL compute its Identity and assign it to the existing project with the highest match score, if that score is at least 0.6; otherwise it SHALL create a new project.
2. THE match score SHALL weigh the chip evidence 0.6 (of which the main chip 0.7) and the part overlap 0.4; two netlists with different main chips SHALL never match.
3. Crystals, oscillators and ESD/TVS arrays SHALL NOT count as identifying chips.
4. A netlist without any chip SHALL be identified by its file name.
5. A new project SHALL be named after its main chip; the user SHALL be able to rename it, and an empty name SHALL restore the automatic name.
6. THE user SHALL be able to merge two projects and to split one version into a project of its own.
7. A diff SHALL only compare versions of the same project.
8. WHEN a store from an older version without projects is opened, THE Store SHALL back up the old index and assign every version to a project once.

### Requirement 2: Several watched folders, one store
**User Story:** As an engineer, I want to watch the export folders of several tools and see one history.

#### Acceptance Criteria
1. THE desktop app SHALL watch up to 20 folders at the same time and remember them across restarts.
2. All folders SHALL write into the same Store; every version SHALL record the folder it came from (`sourceDir`).
3. A remembered folder that cannot be watched (moved, deleted, drive missing) SHALL be listed as unavailable and SHALL be removable.
4. Writes to the Store SHALL be serialized, so two folders saving at the same moment never corrupt it.
5. On the first scan of a folder, existing files SHALL be added oldest first.

### Requirement 7: Clean up old versions
**User Story:** As an engineer, I want to remove old backups so the store does not grow forever.

#### Acceptance Criteria
1. THE Snapshot store settings group SHALL offer a day (default: 90 days ago) and a clean-up button.
2. WHEN the user starts a clean-up, THE app SHALL show how many versions would be deleted and SHALL delete them only after the user confirms.
3. THE clean-up SHALL delete the versions saved before the local start of the chosen day, except the newest version of every project, together with their snapshot files.
4. THE revision numbers of the kept versions SHALL NOT change, also after the store is reopened; a new version SHALL get the highest revision of its project plus one.
5. IF a snapshot file cannot be deleted, THEN THE app SHALL say how many, and the version SHALL no longer be listed.

### Requirement 3: Version notes
**User Story:** As an engineer, I want to write down why a version was made.

#### Acceptance Criteria
1. THE user SHALL be able to give each version a note of at most 200 characters; an empty note SHALL remove it.
2. IF saving a note fails, THEN THE Store SHALL keep the previous note.

### Requirement 4: Settings dialog
**User Story:** As a user, I want the settings in a few clear groups.

#### Acceptance Criteria
1. THE settings SHALL be opened with an icon-only gear button next to the window buttons.
2. THE settings SHALL be grouped into collapsible blocks: General (open by default), Appearance, Snapshot store, KiCad, JLC EDA, AI review connection. The web demo SHALL show only General.
3. General SHALL hold reduced effects, sound, language and, on the desktop, start at login and keep running in the tray (see `background-backup`); they SHALL be saved in `settings.json`, and invalid values SHALL fall back to defaults.
4. WHEN the user presses Escape, THE dialog SHALL close.

### Requirement 5: Colour theme
**User Story:** As a user, I want to change the colours without making the text unreadable.

#### Acceptance Criteria
1. THE Appearance block SHALL offer preset themes, a text colour, a background colour and a reset.
2. IF a colour pair has a contrast ratio below 4.5 (WCAG AA), THEN THE app SHALL refuse it and say why; a stored pair below the limit SHALL be replaced by the default theme.
3. THE native window buttons SHALL take the theme colours.

### Requirement 6: Optional AI review
**User Story:** As an engineer, I want to send a change to a model I choose, and nothing else.

#### Acceptance Criteria
1. Nothing SHALL be sent anywhere unless the user presses AI REVIEW; the UI SHALL name the host the pack is sent to.
2. THE user SHALL choose a Provider; each Provider SHALL keep its own model and key.
3. API keys SHALL be stored encrypted with the operating system's secure storage, one file per Provider, and SHALL never cross the IPC boundary; IF secure storage is unavailable, THEN saving a key SHALL fail instead of writing it in plain text.
4. THE app SHALL accept only `https` URLs, except `http` to the local computer.
5. IF a request takes longer than 120 seconds, THEN THE app SHALL stop it and report the reason.
6. THE answer SHALL be shown in the app and SHALL be downloadable as Markdown.