# Requirements Document

Feature: Submission and release for Kiroween 2026 (Resurrection)

## Introduction
The project must be submitted on Devpost before December 4, 2026, 2:00 pm Pacific Time. Judges first check eligibility (theme, new project, open source with a license, a committed `.kiro` folder), then score potential impact, use of Kiro, design, idea and the demo video. They need a working link that stays free until January 29, 2027. This spec covers everything that turns the finished code into a submission: a public repository, the web demo on GitHub Pages, a GitHub Release with the Windows builds and sample netlists, and up-to-date submission texts.

## Glossary
- **Repository**: `github.com/jmvbj/spice-rewind`.
- **Release**: the GitHub release `v0.1.0` with the portable exe, the zip and a sample netlist archive.
- **Web_Demo**: the browser build at `https://jmvbj.github.io/spice-rewind/`.
- **Submission_Text**: `docs/devpost.md`, the text pasted into the Devpost form.

## Requirements

### Requirement 1: Safe to publish
**User Story:** As the owner, I want nothing private in the repository before it becomes public.

#### Acceptance Criteria
1. BEFORE the Repository is made public, THE whole git history SHALL be scanned for API keys, tokens, private keys and password assignments.
2. THE scan SHALL confirm that `local-test/`, `release/`, `release-new/` and `dist/` were never committed.
3. IF a secret is found, THEN the Repository SHALL stay private and the owner SHALL be asked how to proceed.

### Requirement 2: Public repository and web demo
**User Story:** As a judge, I want to read the code and try the app in a browser.

#### Acceptance Criteria
1. THE Repository SHALL be public, with the MIT license and the `.kiro` folder at its root.
2. THE Web_Demo SHALL be deployed by the existing Pages workflow and SHALL load and run the demo samples.
3. THE Repository SHALL show the Web_Demo URL as its homepage.

### Requirement 3: Windows release with test data
**User Story:** As a judge without EDA files, I want a download that I can test at once.

#### Acceptance Criteria
1. THE zip build SHALL contain a `sample-netlists` folder (`versionA.net`, `versionB.net`, `versionC.net` and a short readme) next to the exe.
2. THE Release SHALL contain the portable exe, the zip and `sample-netlists.zip`, built from the tagged commit.
3. THE release notes SHALL explain the two builds, the samples, and how to pass Windows SmartScreen.

### Requirement 4: Up-to-date submission texts
**User Story:** As a judge, I want the description to match the app I download.

#### Acceptance Criteria
1. THE Submission_Text SHALL describe the current features (KiCad and JLC EDA backup, background backup, cleanup) and how Kiro was used, including all specs, steering, the hook, MCP and the Windows CI.
2. THE Submission_Text and the README SHALL name only links that work.
3. THE test count in the texts SHALL match the latest test run.
