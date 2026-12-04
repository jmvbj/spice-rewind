# SPICE Rewind — Devpost submission text

## Project name

SPICE Rewind

## Elevator pitch (≤ 200 chars)

Backs up KiCad and JLC EDA projects as readable SPICE text, diffs revisions by connectivity, and audits with local rules. Desktop, web, CLI, MCP.

## Category

Resurrection. (Optional: Costume Contest. The UI is a themed amber-CRT, 1970s terminal look.)

## Inspiration

In 1973, SPICE described circuits as a text "card deck", and UNIX pipes let small tools compose through text. Today, EDA netlists are huge exports where a git diff is unreadable, and re-annotating a board renumbers parts and buries the real change. Most people order boards without checking what changed in the circuit. We revived the text-first card deck and the pipe philosophy to make circuits reviewable again, by people and by AI.

## What it does

SPICE Rewind converts netlists exported from JLC EDA (`PROTEL NETLIST 2.0`) and KiCad (`.net`) into one canonical, deterministic SPICE-style text.

- **Snapshots** every revision of the watched folders (desktop app), with a notification and beep on each new version. Versions are grouped by project (named after the main chip) and can carry a note.
- **Backs up KiCad and JLC EDA projects automatically**: the app exports the netlist with `kicad-cli` or with the JLC EDA Pro client's command line (hidden window, temporary copy of the project), so no manual export is needed. Altium and other tools work through an exported Protel netlist.
- **Diffs at the connectivity level**: added, removed and rewired parts and nets. A **Topology** mode matches parts by part, value, footprint and nets, so a pure re-annotation shows zero real changes, while **Designator** mode shows the noise.
- **Audits** with local hardware rules (no simulation): floating pins, single-ended passives, decoupling per power net, power-ground shorts, resistor dividers, BOM mismatches. The audit reads only what the canonical SPICE text contains, so the CLI pipe, the web demo and the desktop app give identical findings.
- **Packages an AI review pack** (diff, findings, SPICE text) to copy or download as Markdown, and exports a report. In the desktop app the pack can also be sent to a model you configure (OpenAI-compatible API, key stored with the OS keychain). Nothing is sent unless you press the button; the web demo makes no network requests.
- **Runs in the background**: optional start at Windows login, a tray icon, and closing the window keeps watching. JLC EDA projects are also backed up every day at 23:59 even while the editor is open, and every schematic of a project gets its own history. Old versions can be cleaned up by date; the newest version of every project is always kept.
- **Ships four ways from one pure engine**: Windows desktop app (portable exe or zip), browser web demo, CLI tools (`eda2spice`, `spicediff`, `spiceaudit`) and an MCP stdio server (`list_projects`, `get_latest_spice`, `get_diff`, `run_audit`).

It does not simulate circuits.

## How we built it

Built entirely in Kiro with a spec-driven workflow: every feature started as a spec, and the code followed the task list.

- **Specs (6):** `spice-rewind` (the engine, 19 EARS requirements, a design with 10 correctness properties), `kicad-adapter`, `jlceda-adapter`, `desktop-workbench` (projects, folders, notes, settings, theme, AI review, cleanup), `background-backup` (tray, start at login, daily backup, several schematics) and `submission-release`.
- **Steering:** `product.md`, `tech.md`, `structure.md` and `hardware-rules.md` fix the stack and strict rules: `src/core/` is pure TypeScript with no Node, Electron or DOM imports, every entry point returns a `Result` and never throws, external programs run only from two adapter modules without a shell, and the audit reads only the SPICE view.
- **Hooks:** a `PostFileSave` hook on `.net`/`.enet` files runs the CLI tools and the MCP tools and summarizes the diff and audit findings.
- **MCP:** `src/mcp/server.ts` exposes the snapshot store to Kiro as `list_projects`, `get_latest_spice`, `get_diff` and `run_audit`.
- **Property-based testing:** fast-check tests, each tagged with its property and the requirements it validates, alongside unit tests. 419 automated tests in 59 files.
- **Verification on clean machines:** a GitHub Actions workflow runs the tests, builds the installer, runs the packaged app from a clean folder, and installs KiCad on a fresh Windows VM to prove that it is found and used. A Docker run reproduces the Linux CI.
- **Stack:** TypeScript, React + Vite, Electron (parsing and diffing in a worker thread), chokidar, `@modelcontextprotocol/sdk` with Zod, vitest, fast-check.

## Challenges we ran into

- Making output deterministic: ordering comes from content (natural sort of designators, numeric pin order), never from input order, so snapshots and diffs are stable.
- Telling real changes from re-annotation noise, which is why Topology matching exists.
- Keeping one pure core usable from Electron, a browser and a CLI, with file watching, snapshots and workers isolated in the Node layer.
- Handling real exports: CRLF, UTF-8 with CJK text, and a netlist of roughly 4,500 lines.
- Driving EDA tools that were never made for it: `kicad-cli`, and the JLC EDA client's command line, which needs a hidden editor session, a copy of the project and waiting for the project to load.
- Working on any computer: tools are found through the installers' registry entries, not fixed paths. A clean Windows VM in CI found a fresh KiCad install this way.
- Packaging Electron on Windows from a folder with a Chinese name (Node's recursive delete silently did nothing there, so old build files ended up in the package).

## Accomplishments that we're proud of

- A real board (RP2354A + AXP173) where removing one part (R13) shows up as one line in the diff, with the nets it touched.
- The topology diff reporting zero changes for a re-annotated board.
- One engine, four channels, same results.
- Parse + diff + audit of a ~4,500-line netlist measured at about 8 ms.
- Automatic backups straight from KiCad and JLC EDA projects, found on any computer through the installers' registry entries.
- 419 automated tests in 59 files, including property tests for the design properties, and a Windows CI that tests the real installer on a fresh machine.

## What we learned

- Writing EARS requirements and correctness properties first made the property tests nearly mechanical to write.
- Steering rules (the pure-core rule) keep an agent from drifting across layers.
- Text is a good interface for both humans and AI: a canonical netlist gives an AI reviewer something precise to read instead of a screenshot.

## What's next

- More audit rules and more EDA formats (Altium through its own scripting).
- Richer MCP tools and snapshot browsing.
- Optional signed builds and other platforms (currently out of scope).

## Built with

TypeScript, React, Vite, Electron, Node.js, chokidar, Model Context Protocol (MCP), Zod, vitest, fast-check, GitHub Pages, Kiro, SPICE, JLC EDA, KiCad

## How did you use Kiro?

We used Kiro for the whole project. **Spec-driven development:** six specs (engine, KiCad adapter, JLC EDA adapter, desktop workbench, background backup, submission and release), each with EARS requirements, a design with correctness properties and a task list that we executed task by task; features added later got their spec first. **Steering:** product, tech, structure and hardware-rules files kept the architecture (pure core, dependency direction, no shell for external programs, audit on the SPICE view only) consistent across the whole build. **Hooks:** a save hook on netlist files runs the CLI and MCP tools and summarizes diff and audit results. **MCP:** a `spice-rewind` stdio server registered in `.kiro/settings/mcp.json` lets Kiro call `list_projects`, `get_latest_spice`, `get_diff` and `run_audit` on the real snapshot store. **Property-based testing:** fast-check tests derived from the design properties, each tagged with the requirements it validates.

## Try it out

- Demo video: https://youtu.be/PgeYR4YH-EY
- Web demo: https://jmvbj.github.io/spice-rewind/
- Source: https://github.com/jmvbj/spice-rewind
- Windows download (portable exe, zip with sample netlists, and the samples alone): https://github.com/jmvbj/spice-rewind/releases/latest

## Testing instructions for judges

**Web demo (no install, nothing uploaded):** open https://jmvbj.github.io/spice-rewind/ and click **LOAD DEMO SAMPLES**. You get the RP2354A + AXP173 board, rev A vs rev B: the diff shows `- R13` (the 4.7k pull-up from +3.3V to IO1/SCL) and the nets it touched. Click **LOAD RE-ANNOTATED DEMO**, then toggle **DESIGNATOR** / **TOPOLOGY** to see re-annotation noise disappear. Use **Changed nets only**, **COPY AI PACK**, **DOWNLOAD AI PACK (.md)** and **EXPORT REPORT (.md)** to try the rest. The gear icon opens the settings (language EN / 中文, reduced effects).

**Windows desktop app:** from the latest release, download the zip (unpack once, starts in under a second, contains a `sample-netlists` folder) or the single portable exe (unpacks itself on every start, about 10 s). No installation. If Windows SmartScreen warns (the build is unsigned), click **More info → Run anyway**. Click **ADD FOLDER…**, choose an empty folder, then copy `versionA.net` into it and afterwards `versionB.net` (from `sample-netlists`, or `sample-netlists.zip` of the release). A notification and beep announce the new version; copy `versionC.net` and switch the diff to **TOPOLOGY** to see 0 real changes. If KiCad 7+ or JLC EDA Pro 4.1.70+ is installed, a folder with one of their projects is backed up without any export.

**Sample files:** `sample-netlists/` in the zip, `sample-netlists.zip` in the release, or `samples/` in the repository (`versionA.net`, `versionB.net`, `versionC.net`).

**CLI and MCP (optional):** after `npm.cmd install` and the CLI build, run `node dist/cli/eda2spice.js samples/versionB.net | node dist/cli/spiceaudit.js`. The MCP server is registered in `.kiro/settings/mcp.json` for use in Kiro.
