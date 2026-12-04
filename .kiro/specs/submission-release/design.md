# Design Document

Feature: Submission and release.

## Overview
No application logic changes. The work is packaging, publishing and text.

## Architecture
- Secret scan: `git log -p --all` searched with patterns for key formats (`sk-`, `ghp_`, `AKIA`, `-----BEGIN ... PRIVATE KEY`) and assignments (`api_key=`, `password=`, `token=`).
- Samples: `electron-builder.yml` `extraFiles` copies `samples/*.net` and `samples/README.txt` to `sample-netlists/` next to the exe. The portable exe unpacks to a temporary folder, so the same files are also attached to the Release as `sample-netlists.zip`.
- Publishing with `gh`: `gh repo edit --visibility public`, Pages with `build_type=workflow` (REST `POST/PUT repos/{repo}/pages`), re-run of `pages.yml`, `gh release create v0.1.0`.

## Components and Interfaces
- `electron-builder.yml`: new `extraFiles` entry.
- `samples/README.txt`: how to use the samples.
- `docs/devpost.md`, `README.md`, `docs/HANDOFF.md`: texts.

## Data Models
None.

## Correctness Properties

### Property 1: Every link in the submission works
For every URL in `docs/devpost.md` and the README quick start, an HTTP request returns success after publishing.
**Validates: Requirements 2.2, 3.2, 4.2**

## Error Handling
- A found secret stops the publishing (Requirement 1.3).
- A failing Pages run is fixed before the Release is made, so the texts never point to a broken page.

## Testing Strategy
Full test suite and type check before publishing; after publishing, the Pages run must pass and the release assets must download.
