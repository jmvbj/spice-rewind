# SPICE Rewind

SPICE Rewind revives two ideas from 1973: the text-first SPICE "card deck" netlist as the way to read a circuit, and the UNIX pipe philosophy of small tools that compose through text streams (`eda2spice | spicediff | spiceaudit`). It turns EDA-exported netlists (JLC EDA `PROTEL NETLIST 2.0`, KiCad `.net`) into a canonical, deterministic SPICE-style text form, snapshots every revision of a watched folder, diffs revisions at the connectivity level, audits the circuit with local hardware rules, and packages the result for AI review. It is **not** a simulator: there is no circuit solver, no chip voltage-rating database and no strict graph isomorphism.

- **Demo video (2:36):** https://youtu.be/PgeYR4YH-EY
- **Live demo (browser, no uploads):** https://jmvbj.github.io/spice-rewind/
- **Desktop download (Windows):** https://github.com/jmvbj/spice-rewind/releases/latest (single-file portable `.exe`, or a `.zip` to unpack once for a faster start on slower computers)

![SPICE Rewind screenshot](docs/screenshot.png)

> Screenshot placeholder: `docs/screenshot.png` is still to be added.

Built for Kiroween 2026, Resurrection category.

## Features

- **Folder watcher and snapshot timeline.** The desktop app watches one or more folders and stores a snapshot of every new netlist revision in one shared store (`%APPDATA%\spice-rewind\snapshots`). The whole folder is treated as one design history, so date-named JLC exports (`Netlist_Schematic1_2026-12-03.net`) become consecutive versions. Duplicates and unparseable files are skipped and reported.
- **KiCad projects (automatic backup).** KiCad stores schematics as `.kicad_sch`, not netlists. When a watched folder contains a KiCad project, the app runs `kicad-cli sch export netlist` (found in the usual install paths or chosen in settings) into a temp directory and snapshots the result. Triggers: KiCad closes the project (lock file removed), app startup, 10 minutes idle after a schematic change, or the manual backup button. The app starts `kicad-cli` as a plain child process without a shell or admin rights. If it is missing or too old, the UI shows a specific reason and you can still export a `.net` by hand.
- **JLC EDA projects (automatic backup).** For `.eprj`, `.eprj2` and `.eprj3` projects in a watched folder, the app drives the command line that the JLC EDA Pro client (4.1.70 or newer) ships with: it opens a temporary copy of the project in a hidden window, exports the Protel2 netlist with the official API and snapshots it. The client is found through the installer's registry entry, `PATH` and the usual folders, or chosen in the settings. The app never touches an editor window you have open: a project is backed up after the editor is closed. One export takes about 30 to 40 seconds in the background.
- **Runs in the background.** Optional start at Windows login (hidden), a tray icon, and closing the window keeps the app in the tray. JLC EDA projects are also backed up every day at 23:59 even while the editor is open (from the last saved state), and every schematic of a JLC EDA project gets its own history.
- **Canonical SPICE.** Deterministic text output: ordering comes from content (natural sort of designators, numeric pin order), never from input order.
- **Diff, two modes.**
  - `designator`: compares by reference designator.
  - `topology`: matches parts by part type + value + footprint + connected nets, so pure re-annotation (renumbering R1 to R7) is not reported as a change. The bundled **re-annotated demo** (rev C only renumbers 12 parts) shows noise in designator mode and 0 real changes in topology mode.
- **Local audit rules** (parameters in `src/core/rules.ts`; findings sorted error, warn, info):

  | Rule | Condition | Severity |
  |---|---|---|
  | Floating pin | Pin connected to nothing, pin alone on a named net, or component with no connected pin | warn |
  | Single-ended passive | Two-pin R/C/L with one pin connected to nothing else | warn |
  | Decoupling count | Per power net, capacitors between it and ground | info |
  | Decoupling minimum | Count below `minDecoupling` (default 1) | warn |
  | Power-ground short | Power net tied to ground directly or through a 0 ohm resistor | error |
  | Resistor divider | Two series resistors between power and ground; computes Vout | info |
  | BOM mismatch | Same value, different footprints | info |
  | Unparseable value | Resistor value is not a number with optional suffix | info |

  Defaults: power nets `+3.3V`, `+5V`, `VBUS`, `BAT`, `VCC`, `VDD`, `LDO*`, `DVDD`. The audit reads only what the canonical SPICE text contains, so a netlist and its SPICE give the same findings.
- **ASCII connection view.** Depth-2 text tree around a component or net; diff lines are clickable.
- **AI review pack.** One text bundle: rules, diff, findings, canonical SPICE and ASCII view, with review instructions.
- **Markdown report** of the diff and audit.
- **EN / 中文 UI**, amber CRT style.
- **Notifications and CRT beep** when a new version is snapshotted (OS notification, with an in-window fallback; beep can be turned off in settings).
- **CLI tools:** `eda2spice`, `spicediff`, `spiceaudit`.
- **MCP stdio server:** `list_projects`, `get_latest_spice`, `get_diff`, `run_audit`.

All channels share one pure engine in `src/core/`.

## Quick start (for judges)

### Web demo
1. Open https://jmvbj.github.io/spice-rewind/.
2. Click **LOAD DEMO SAMPLES** (RP2354A + AXP173 board; rev B removed R13, the 4.7k pull-up from +3.3V to IO1/SCL). Look at the diff, the audit findings and the ASCII view.
3. Click **LOAD RE-ANNOTATED DEMO**, then switch the diff between `designator` and `topology` mode.

### Windows portable exe or zip
1. Download `SPICE-Rewind-<version>-portable.exe` from the [latest release](https://github.com/jmvbj/spice-rewind/releases/latest). The exe unpacks itself on every start and shows a splash image meanwhile; on a slower computer download `SPICE-Rewind-<version>-win-x64.zip` instead, unpack it once and run `SPICE Rewind.exe` (starts in about a second).
2. The exe is **unsigned**, so Windows SmartScreen may warn. Click **More info**, then **Run anyway**.
3. Try the watcher: create an empty folder, add it with **ADD FOLDER…** in the app (several folders can be watched at once; they share one snapshot store, shown in Settings), copy `versionA.net` into it, then overwrite it with `versionB.net` (or copy B in as a new file). The samples are in the `sample-netlists` folder of the zip, in `sample-netlists.zip` of the release, and in `samples/` of this repository. Each stored revision appears on the timeline with a diff against the previous one.

## Build from source (Windows)

Requires Node 24. Use `npm.cmd` in PowerShell to avoid execution-policy problems with `npm.ps1`.

```powershell
# optional, if the Electron download is slow or blocked
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_BUILDER_BINARIES_MIRROR = "https://npmmirror.com/mirrors/electron-builder-binaries/"

npm.cmd install
npm.cmd test
```

| Script | What it does |
|---|---|
| `npm.cmd test` | `vitest --run` (unit, property, perf tests) |
| `npm.cmd run typecheck` | `tsc` on the project and on `tsconfig.core.json` (core purity check) |
| `npm.cmd run build:web` | Vite build of the web demo |
| `npm.cmd run build:pages` | Web build plus GitHub Pages post-processing |
| `npm.cmd run build:cli` | Bundles the CLI tools into `dist/cli/` |
| `npm.cmd run build:mcp` | Bundles the MCP server into `dist/mcp/server.js` |
| `npm.cmd run build:electron` | Builds renderer, main and preload |
| `npm.cmd run start:desktop` | Builds and launches the Electron app |
| `npm.cmd run build:desktop` | Builds and packages the portable exe and the zip with electron-builder (output in `release/`) |

## CLI usage

After `npm.cmd run build:cli`, run the tools with `node dist/cli/<tool>.js`. (`package.json` also declares `bin` entries `eda2spice`, `spicediff`, `spiceaudit`.)

```powershell
# netlist -> Canonical SPICE (file argument or stdin)
node dist/cli/eda2spice.js samples/versionA.net > a.cir

# diff two netlists or Canonical SPICE files; --mode designator (default) | topology
node dist/cli/spicediff.js samples/versionA.net samples/versionB.net
node dist/cli/spicediff.js --mode topology samples/versionB.net samples/versionC.net

# audit a netlist or Canonical SPICE (file argument or stdin)
node dist/cli/spiceaudit.js samples/versionB.net
Get-Content samples/versionB.net | node dist/cli/eda2spice.js | node dist/cli/spiceaudit.js
```

`spicediff` takes exactly two file arguments (it does not read stdin).

| Tool | Exit codes |
|---|---|
| `eda2spice` | 0 ok, 1 input or parse error |
| `spicediff` | 0 ok, 1 bad arguments or input/parse error |
| `spiceaudit` | 0 no error-level finding, **2** at least one error-level finding, 1 input or parse error |

Warnings go to stderr; results go to stdout.

## MCP server

Build it with `npm.cmd run build:mcp`, then register it in `.kiro/settings/mcp.json` using absolute paths for your machine:

```json
{
  "mcpServers": {
    "spice-rewind": {
      "command": "node",
      "args": ["C:\\path\\to\\spice-rewind\\dist\\mcp\\server.js", "C:\\path\\to\\watched-folder"],
      "env": {},
      "disabled": false,
      "autoApprove": ["get_latest_spice", "get_diff", "run_audit"]
    }
  }
}
```

The repo's own `.kiro/settings/mcp.json` contains the author's machine paths; replace them. The second argument is the snapshot store of the desktop app (its path is shown in Settings; by default `%APPDATA%\spice-rewind\snapshots`), or any folder that contains a `.spicerewind` store. If omitted, the server uses the `SPICE_REWIND_FOLDER` environment variable, then the current directory. Every tool also accepts a `folder` argument.

| Tool | Arguments (all optional) | Returns |
|---|---|---|
| `list_projects` | `folder` | Projects in the store (one design each, named after the main chip) with their version counts |
| `get_latest_spice` | `folder`, `project`, `file` (netlist path, bypasses the store) | Canonical SPICE of the latest snapshot |
| `get_diff` | `folder`, `project`, `from`, `to` (snapshot sequence numbers), `mode` (`designator` or `topology`) | Diff report; default is previous vs latest |
| `run_audit` | `folder`, `project`, `seq`, `changedNetsOnly`, `file` | Audit findings of the latest (or given) snapshot |

## How Kiro was used

- **Spec-driven development.** `.kiro/specs/spice-rewind/` holds the requirements (EARS acceptance criteria), the design with 10 correctness properties, and the task list the implementation followed: [requirements.md](.kiro/specs/spice-rewind/requirements.md), [design.md](.kiro/specs/spice-rewind/design.md), [tasks.md](.kiro/specs/spice-rewind/tasks.md).
- **Steering files** (`.kiro/steering/`):
  - `product.md`: what the product is and is not (no simulation), delivery channels, out-of-scope items.
  - `tech.md`: stack, the pure-core rule (`src/core/` has no Node/Electron/DOM imports, functions return `Result<T>` and never throw), error handling, Windows/PowerShell notes, test conventions.
  - `structure.md`: directory layout and the dependency direction (everything may import `core`, `core` imports nothing).
  - `hardware-rules.md`: the audit rule table and default thresholds; included automatically when audit, rules or `.net` files are open.
- **Agent hook.** `.kiro/hooks/netlist-audit.json` is a `PostFileSave` hook on `.net`/`.enet` files: it runs `eda2spice` and `spiceaudit` on the saved file (building the CLI if needed), calls the MCP `get_diff` and `run_audit` tools when available, and summarizes what changed and the findings by severity. It modifies no files.
- **MCP server used from Kiro chat.** The server above lets the chat ask for the latest SPICE, a diff or an audit directly from the snapshot store.
- **Property-based tests** with fast-check (at least 100 runs each) cover the correctness properties from the design; unit tests use vitest. A perf test checks parse + generate + diff + audit of a ~4500-line netlist.

## Known limitations

1. The audit is limited to what the canonical SPICE text contains (designators, values, footprints, net names, connectivity). Checks that need pin names, such as I2C pull-ups, are not offered. In return `spiceaudit file.net`, `eda2spice file.net | spiceaudit` and the desktop app always give identical findings.
2. Parsing Canonical SPICE back into a model is lossy: pin ids become ordinals and unconnected pins get placeholder `__PAD_n` nets.
3. Topology matching uses part + value + footprint + net signatures. It is not full graph isomorphism.
4. The desktop build is Windows-only and the exe is unsigned.
5. No circuit simulation.

## License

MIT. See [LICENSE](LICENSE).
