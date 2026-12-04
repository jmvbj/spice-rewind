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
- **Ships four ways from one pure engine**: Windows desktop app, browser web demo, CLI tools (`eda2spice`, `spicediff`, `spiceaudit`) and an MCP stdio server (`get_latest_spice`, `get_diff`, `run_audit`).

It does not simulate circuits.

## How we built it

Built entirely in Kiro with a spec-driven workflow.

- **Specs:** requirements in EARS form, a design with 10 correctness properties, then a task list that we executed step by step.
- **Steering:** `product.md`, `tech.md` and `structure.md` fix the stack and a strict rule: `src/core/` is pure TypeScript with no Node, Electron or DOM imports, and every entry point returns a `Result` and never throws. All delivery channels depend on it, not the reverse.
- **Hooks:** a `PostFileSave` hook on `.net`/`.enet` files runs the CLI tools and the MCP tools and summarizes the diff and audit findings.
- **MCP:** `src/mcp/server.ts` exposes the engine to Kiro as `get_latest_spice`, `get_diff` and `run_audit`.
- **Property-based testing:** fast-check tests, each tagged with its property and the requirements it validates, alongside unit tests. 417 automated tests in 59 files.
- **Stack:** TypeScript, React + Vite, Electron (portable Windows exe, parsing and diffing in a worker thread), chokidar, `@modelcontextprotocol/sdk` with Zod, vitest, fast-check.

## Challenges we ran into

- Making output deterministic: ordering comes from content (natural sort of designators, numeric pin order), never from input order, so snapshots and diffs are stable.
- Telling real changes from re-annotation noise, which is why Topology matching exists.
- Keeping one pure core usable from Electron, a browser and a CLI, with file watching, snapshots and workers isolated in the Node layer.
- Handling real exports: CRLF, UTF-8 with CJK text, and a netlist of roughly 4,500 lines.
- Packaging and downloading Electron on Windows.

## Accomplishments that we're proud of

- A real board (RP2354A + AXP173) where removing one part (R13) shows up as one line in the diff, with the nets it touched.
- The topology diff reporting zero changes for a re-annotated board.
- One engine, four channels, same results.
- Parse + diff + audit of a ~4,500-line netlist measured at about 8 ms.
- Automatic backups straight from KiCad and JLC EDA projects, found on any computer through the installers' registry entries.
- 417 automated tests in 59 files, including property tests for the 10 design properties.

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

We used Kiro for the whole project. **Spec-driven development:** EARS requirements, a design with 10 correctness properties, and a task list we executed task by task. **Steering:** product, tech and structure files kept the architecture (pure core, dependency direction) and Windows conventions consistent. **Hooks:** a save hook on netlist files runs the CLI and MCP tools and summarizes diff and audit results. **MCP:** a `spice-rewind` stdio server registered in `.kiro/settings/mcp.json` lets Kiro call `get_latest_spice`, `get_diff` and `run_audit` directly. **Property-based testing:** fast-check tests derived from the design properties, each tagged with the requirements it validates.

## Try it out

- Web demo: https://jmvbj.github.io/spice-rewind/
- Source: https://github.com/jmvbj/spice-rewind
- Windows download (portable exe): https://github.com/jmvbj/spice-rewind/releases/latest

## Testing instructions for judges

**Web demo (no install, nothing uploaded):** open https://jmvbj.github.io/spice-rewind/ and click **LOAD DEMO SAMPLES**. You get the RP2354A + AXP173 board, rev A vs rev B: the diff shows `- R13` (the 4.7k pull-up from +3.3V to IO1/SCL) and the nets it touched. Click **LOAD RE-ANNOTATED DEMO**, then toggle **DESIGNATOR** / **TOPOLOGY** to see re-annotation noise disappear. Use **Changed nets only**, **COPY AI PACK**, **DOWNLOAD AI PACK (.md)** and **EXPORT REPORT (.md)** to try the rest. The `EN | 中文` switch changes the language, and **Sound** toggles audio.

**Windows desktop app:** download the exe from the latest release and run it (portable, no install). If Windows SmartScreen warns (the build is unsigned), click **More info → Run anyway**. Click **ADD FOLDER…**, choose an empty folder, then copy `samples/versionA.net` into it and afterwards `samples/versionB.net`. A notification and beep announce the new version. If KiCad 7+ or JLC EDA Pro 4.1.70+ is installed, a folder with one of their projects is backed up without any export.

**Sample files:** `samples/versionA.net`, `samples/versionB.net`, `samples/versionC.net` in the repository.

**CLI and MCP (optional):** after `npm.cmd install` and the CLI build, run `node dist/cli/eda2spice.js samples/versionB.net | node dist/cli/spiceaudit.js`. The MCP server is registered in `.kiro/settings/mcp.json` for use in Kiro.
