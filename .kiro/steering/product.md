# Product: SPICE Rewind

SPICE Rewind turns EDA-exported netlists into a canonical, deterministic SPICE-style text form, snapshots every revision of a watched folder, diffs revisions at the connectivity level, audits the circuit with local hardware rules, and packages the result for AI review.

## Concept

- Revives the 1973 text-first SPICE "card deck" netlist as the primary interface for reading and reviewing a circuit.
- Revives the 1973 UNIX pipe philosophy: small tools that compose through text streams, e.g. `eda2spice | spicediff | spiceaudit`.
- It does NOT perform circuit simulation (no MNA solver, no chip voltage-rating database, no strict graph isomorphism).

## Delivery channels

All four share one pure engine in `src/core/`:

- Windows desktop app (Electron, amber CRT three-pane UI, folder watcher, snapshots)
- Web demo (browser only, no uploads)
- CLI tools: `eda2spice`, `spicediff`, `spiceaudit`
- MCP stdio server: `get_latest_spice`, `get_diff`, `run_audit`

## Target users

Hardware engineers using JLC EDA (`PROTEL NETLIST 2.0` export) or KiCad (`.net` S-expression export).

## Hackathon

Kiroween 2026, Resurrection category.

## Out of scope

Cassette audio snapshots, real SPICE simulation, macOS builds, code signing.
