# Design Document

## Overview

SPICE Rewind converts EDA-exported netlists into a canonical, deterministic SPICE-style
text form, snapshots every revision of a watched folder, diffs revisions at the
connectivity level, audits the circuit against hardware rules, and packages the result for
AI review. It performs no circuit simulation.

The design is organized around one rule: **all circuit logic is pure and platform-free.**
Parsers, the canonical SPICE generator, the diff engine, the audit engine, the ASCII view
builder and the AI-pack builder live in `src/core/` and depend on nothing but the
TypeScript standard library. They take strings and plain objects in and return plain
objects out. Every other surface — the Electron desktop app, the web demo, the CLI tools
and the MCP server — is a thin adapter that feeds text to the core and renders what comes
back. This keeps the same tested logic behind four delivery channels and lets the core run
unchanged in a browser, in Node and in a worker thread.

Research findings that shaped the design:

- **Real Protel sample structure** (confirmed by reading the two workspace sample files):
  the file starts with the literal line `PROTEL NETLIST 2.0`, uses CRLF endings, and holds
  72 component blocks and 43 net blocks in version A (71 components in version B). A
  component block is `[` … `]`; the first four labeled fields are `DESIGNATOR`, `FOOTPRINT`,
  `PARTTYPE`, `DESCRIPTION`, each on the line after its label, followed by key/value line
  pairs, a lone `*` line, then `]`. Property values include CJK text
  (e.g. `微控制器`, `树莓派`) and embedded semicolons, confirming the UTF-8 and
  single-token-field requirements. A net block is `(`, then the net name on its own
  (indented, trailing spaces), then pin lines of the shape
  `U2-26 RP2354A-RUN Passive`, then `)`. The component value lives in the `Value` property
  (e.g. R13 `4.7k`, C20 `0.1UF`); `Name` mirrors it for passives.
- **The IO1 change (Requirement 6.12)**: in version A net `IO1` carries `U2-3`, `U4-1` and
  `R13-1`; in version B resistor `R13` is deleted, so `IO1` carries only `U2-3` and `U4-1`.
  The diff must surface `IO1` losing pin `R13-1` and `R13` being removed. This confirms the
  diff must report both component removal and the net membership change.
- **MCP TypeScript SDK**: the current `@modelcontextprotocol/sdk` exposes a high-level
  `McpServer` with `registerTool(name, { title, description, inputSchema }, handler)` where
  `inputSchema` is a map of Zod validators, served over `StdioServerTransport`
  ([MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)). Tool
  handlers return `{ content: [{ type: "text", text }] }` and signal failure with
  `{ isError: true, content: [...] }`. Content rephrased for compliance with licensing
  restrictions.
- **File watching**: `chokidar` is the standard cross-platform watcher; its
  `awaitWriteFinish` option provides the debounce semantics Requirement 5.2 needs, and its
  `.close()` returns a promise for the clean-shutdown requirement.

## Architecture

### Layered structure

```mermaid
flowchart TB
  subgraph Core["src/core (pure TypeScript, no Node/DOM/Electron)"]
    FD[Format Detector]
    PP[Protel Parser]
    KP[KiCad Parser]
    SG[SPICE Generator]
    DE[Diff Engine]
    AE[Audit Engine]
    AV[ASCII View Builder]
    AP[AI Pack Builder]
    FD --> PP
    FD --> KP
    PP --> SG
    KP --> SG
    SG --> DE
    SG --> AE
  end

  subgraph Node["src/node (Node-only side effects)"]
    SS[Snapshot Store fs]
    FW[Folder Watcher chokidar]
    FW --> SS
  end

  subgraph Channels["Delivery channels"]
    DESK[Electron app]
    WEB[Web demo]
    CLI[CLI: eda2spice / spicediff / spiceaudit]
    MCP[MCP stdio server]
  end

  Channels --> Core
  DESK --> Node
  CLI --> Node
  MCP --> Node
```

### Dependency rule

`src/core/` imports nothing from `src/node/`, `electron`, `fs`, `path` or the DOM. The
dependency arrow only ever points toward the core. A lint check and the build config
(separate `tsconfig` for the core) enforce this. The core communicates results as plain
serializable objects so they cross the Electron IPC boundary, the worker-thread boundary
and JSON snapshot storage without transformation.

### Processing pipeline

Every channel runs the same pipeline on a netlist string:

```mermaid
sequenceDiagram
  participant In as Netlist text
  participant FD as detectFormat
  participant P as parse
  participant G as generateSpice
  participant Out as Result

  In->>FD: raw string
  FD-->>P: { format, parser }
  P-->>G: Netlist_Model (+ warnings)
  G-->>Out: Canonical_SPICE
  Note over P,Out: diff/audit/ascii consume the<br/>same Netlist_Model, not the text
```

### Desktop threading

The Electron main process owns the folder watcher and the snapshot store. Parsing,
generation, diff and audit run in a Node `worker_thread` spawned by the main process so a
4500-line file (Requirement 16.2) never blocks the UI. Results travel main → renderer over
`ipcMain`/`ipcRenderer` through a `contextBridge` preload (`contextIsolation: true`,
`nodeIntegration: false`). The renderer is pure React and never touches `fs` or `require`.

## Components and Interfaces

### Core result type

Every core entry point returns a discriminated result instead of throwing (Requirements
3.8, 15.1):

```typescript
export type Result<T> =
  | { ok: true; value: T; warnings: Warning[] }
  | { ok: false; error: EngineError; warnings: Warning[] };

export interface EngineError {
  code: 'EMPTY' | 'UNKNOWN_FORMAT' | 'UNCLOSED_BLOCK' | 'UNBALANCED_PARENS'
      | 'PARSE' | 'NOT_FOUND';
  message: string;
  line?: number;        // 1-based source line when known
}

export interface Warning {
  code: string;
  message: string;
}
```

### Netlist model (shared by both parsers)

```typescript
export type ElectricalType =
  | 'Passive' | 'Input' | 'Output' | 'Bidirectional' | 'Power'
  | 'Open' | 'Unknown';

export interface Pin {
  designator: string;       // "U2"
  pinId: string;            // "26"
  partPinName?: string;     // "RP2354A-RUN"
  electricalType?: ElectricalType;
}

export interface Component {
  designator: string;       // "R13"
  partType: string;         // PARTTYPE, e.g. "Res_0603"
  footprint: string;        // FOOTPRINT, e.g. "R0603"
  value?: string;           // from "Value"/"Name" property, e.g. "4.7k"
  properties: Record<string, string>;  // all key/value pairs
}

export interface Net {
  name: string;             // "IO1", "+3.3V", "$1N154"
  pins: Pin[];
}

export interface NetlistModel {
  sourceName: string;
  format: 'protel' | 'kicad';
  components: Component[];
  nets: Net[];
}
```

### Format detector — `src/core/detect.ts`

```typescript
export function detectFormat(input: string | null | undefined):
  Result<'protel' | 'kicad'>;
```

Trims a leading UTF-8 BOM, rejects null/undefined/empty with `code: 'EMPTY'` and message
`"Netlist is empty"` (Requirement 3.4). Selects Protel when the first non-blank line is
`PROTEL NETLIST 2.0` (3.2); selects KiCad when the content contains an `(export`
S-expression with a `(components` section (3.3). Otherwise returns `UNKNOWN_FORMAT` with a
message listing the supported formats (3.5). Detection reads content only, never the file
extension (3.1).

### Protel parser — `src/core/parseProtel.ts`

```typescript
export function parseProtel(input: string, sourceName: string): Result<NetlistModel>;
```

A line-oriented state machine over BOM-stripped, CRLF/LF-normalized lines (Requirements
1.4, 1.5). States: `TOP → COMPONENT → NET`.

- `[` opens a component block; the parser reads the four labeled fields
  (`DESIGNATOR`, `FOOTPRINT`, `PARTTYPE`, `DESCRIPTION`) then consumes key/value line pairs
  until the `*` sentinel, then expects `]`. Non-ASCII values are preserved verbatim
  (1.2). `value` is taken from the `Value` property, falling back to `Name`.
- `(` opens a net block; the first non-blank line is the net name (trimmed of surrounding
  whitespace), each following pin line is split into `designator-pinId partPinName
  electricalType` by splitting the first token on its first `-` and reading the two
  trailing whitespace-separated tokens (1.3); `)` closes it.
- An EOF inside an open block yields `UNCLOSED_BLOCK` naming the block type and the 1-based
  line where it began (1.6).
- A pin whose designator has no component block produces a `Warning` naming the net and
  designator; parsing continues (1.7).

### KiCad parser — `src/core/parseKicad.ts`

```typescript
export function parseKicad(input: string, sourceName: string): Result<NetlistModel>;
```

A minimal S-expression tokenizer/reader builds a nested node tree, then maps `(comp (ref …)
(value …) (footprint …) (libsource …))` to `Component` and `(net (name …) (node (ref …)
(pin …)))` to `Net` (Requirements 2.1–2.3). Unbalanced parentheses return
`UNBALANCED_PARENS` with the failing line number (2.4). The output is the same
`NetlistModel` shape so all downstream code is parser-agnostic (2.5).

### Parse entry point — `src/core/parse.ts`

```typescript
export function parseNetlist(input: string | null | undefined, sourceName: string):
  Result<NetlistModel>;
```

Runs `detectFormat` then dispatches to the matching parser. This is the single function the
channels call.

### SPICE generator — `src/core/generateSpice.ts`

```typescript
export function generateSpice(model: NetlistModel): string;
```

Emits header comment lines (prefix `*`) with source name, format, component count and net
count (Requirement 4.5), then one line per component sorted by designator with Natural_Sort
(4.2): `<Designator> <net@pin1> <net@pin2> … <value|partType> <footprint>` with nets in
ascending pin-id order (4.1). Ground nets (`GND/AGND/PGND/DGND/0`, case-insensitive) become
node `0` (4.3). An unconnected pin emits `NC_<Designator>_<PinId>` (4.7). Whitespace inside
any net name, value or footprint field is replaced with `_` so each field stays one token
(4.8). Because every ordering decision is derived from content (natural sort of designators,
numeric sort of pin ids, canonical net identity), reordered inputs produce byte-identical
output (4.4) and the output is idempotent under reparse+regenerate (4.6).

### Diff engine — `src/core/diff.ts`

```typescript
export type DiffMode = 'designator' | 'topology';

export interface DiffReport {
  added: ComponentRef[];
  removed: ComponentRef[];
  rewired: RewireEntry[];        // "R13 pin 1: IO1 -> NET"
  changed: ValueChange[];        // value/footprint changes
  touchedNets: string[];         // for "changed nets only" audit
}
```

`designator` mode matches components by designator (6.1). `topology` mode matches by
`Component_Signature` = `(partType, footprint, multiset of connected net identities)` (6.2).
Auto-nets (`$1N<digits>` or `Net-(…`) are resolved to an identity derived from the sorted
set of pins they contain, never from the generated name (6.3, 6.10), so a consistent
designator renaming yields an empty report in topology mode (6.10). Added/removed/rewired/
changed entries follow Requirements 6.4–6.7. The engine is written so swapping inputs
exchanges added↔removed and reverses each rewire's net pair (6.9), and identical inputs give
an empty report in both modes (6.8).

### Audit engine — `src/core/audit.ts`

```typescript
export interface RuleTable {
  powerNetPatterns: string[];   // default +3.3V,+5V,VBUS,BAT,VCC,VDD,LDO*,DVDD
  pullupMinOhms: number;
  pullupMaxOhms: number;
  minDecoupling: number;
}

export function audit(model: NetlistModel, rules: RuleTable,
                      changedNets?: Set<string>): AuditFinding[];

export interface AuditFinding {
  ruleId: string;
  severity: 'error' | 'warn' | 'info';
  message: string;
  designators: string[];
  nets: string[];
}
```

Implements Requirements 7.1–7.9: floating pins, single-ended passives, missing I²C pull-ups
on `SDA`/`SCL` nets, decoupling-cap counting and minimum, power-to-ground shorts, resistor
dividers, value/footprint mismatches, and unparseable resistor values. Resistor values are
parsed as a number with an optional unit suffix (`k`, `M`, `R`, `u`, `n`, `p`); a value that
will not parse skips value-dependent rules for that component and emits an info finding
(7.9). When `changedNets` is supplied, only findings touching a net in that set are kept
(7.10). All thresholds come from the `RuleTable` (7.11). Findings are returned sorted by
severity (error, warn, info) then rule id (7.12).

### ASCII view builder — `src/core/asciiView.ts`

```typescript
export function buildAsciiView(model: NetlistModel,
  selection: { kind: 'component' | 'net'; id: string }): Result<string>;
```

Builds a depth-2 tree centered on a component or net (Requirement 19.1–19.3). Power/ground
nets with more than 10 pins show the first 10 in Natural_Sort order plus an "N more" line
(19.4). A missing selection returns `NOT_FOUND` naming it (19.5). Output is printable ASCII
only (19.6).

### AI pack builder — `src/core/aiPack.ts`

```typescript
export function buildAiPack(input: {
  rulesText: string; diff?: DiffReport; findings: AuditFinding[];
  spice: string; asciiView: string;
}): string;
```

Concatenates, in order, the hardware review rules, the diff report, the audit findings, the
full canonical SPICE and the ASCII view (Requirement 8.2). When no earlier snapshot exists
the diff section is omitted and replaced by a line stating so (8.5).

### Node layer — `src/node/`

- `snapshotStore.ts`: reads/writes `.spicerewind/` (index JSON + per-version JSON holding
  timestamp, source name, content hash, sequence number, canonical SPICE and the parsed
  model). Writes go to a temp file then `rename` into place (15.5). Hash-equal snapshots are
  skipped (5.4). Invalid JSON files are skipped with a warning (15.3).
- `watcher.ts`: wraps `chokidar` watching `*.net`, with `awaitWriteFinish` set to ~500 ms
  stability (5.2) and a 5×200 ms read-retry on file locks (3.7). `.close()` releases all
  watchers on shutdown (5.10, 15.4).

### Channel adapters

- `src/cli/`: `eda2spice`, `spicediff`, `spiceaudit` read stdin or file args and write only
  result text to stdout, errors to stderr with non-zero exit; `spiceaudit` exits 2 when any
  error-severity finding is present (Requirement 10).
- `src/mcp/server.ts`: `McpServer` over `StdioServerTransport` registering
  `get_latest_spice`, `get_diff`, `run_audit` with Zod input schemas; store path from CLI
  arg or env var (Requirement 9).
- `src/main/` (Electron main + preload) and `src/renderer/` (React UI): wiring for the
  three-pane amber CRT interface, notifications, beep, clipboard and report export
  (Requirements 8, 11, 12, 14, 18).
- `src/web/`: browser entry that runs the core on dropped files with no network calls
  (Requirement 13).

## Data Models

### Snapshot store on disk

```
<watched folder>/.spicerewind/
  index.json                     # [{ seq, timestamp, sourceName, hash,
                                 #    componentCount, netCount }]
  0001-<sourceName>.json         # { ...meta, spice, model }
  0002-<sourceName>.json
```

`index.json` is the ordered timeline (Requirement 5.7). Each version file is self-contained
so a corrupt file can be skipped without losing the rest (15.3).

### Rule table default

```typescript
export const DEFAULT_RULES: RuleTable = {
  powerNetPatterns: ['+3.3V', '+5V', 'VBUS', 'BAT', 'VCC', 'VDD', 'LDO*', 'DVDD'],
  pullupMinOhms: 1_000,
  pullupMaxOhms: 10_000,
  minDecoupling: 1,
};
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid
executions of a system — essentially, a formal statement about what the system should do.
Properties serve as the bridge between human-readable specifications and machine-verifiable
correctness guarantees.*

### Property 1: SPICE generation is order-independent

*For any* two Netlist_Models that contain the same components and the same connections but
list their components, nets or pins in any order, `generateSpice` produces byte-identical
output.

**Validates: Requirements 4.4**

### Property 2: SPICE generation is idempotent under reparse

*For any* Netlist_Model, parsing the canonical SPICE produced from it and regenerating
canonical SPICE from that reparse produces output identical to the first output.

**Validates: Requirements 4.6**

### Property 3: Ground nets collapse to node 0

*For any* Netlist_Model, every field in the canonical SPICE that corresponds to a
Ground_Net is the single token `0`, and no Ground_Net name appears in the body.

**Validates: Requirements 4.3**

### Property 4: Every emitted field is a single token

*For any* Netlist_Model, every whitespace-separated field of every component line in the
canonical SPICE contains no internal whitespace.

**Validates: Requirements 4.8**

### Property 5: Diff of a model with itself is empty

*For any* Netlist_Model and either diff mode, diffing the model against itself returns a
report with no added, removed, rewired or changed entries.

**Validates: Requirements 6.8**

### Property 6: Diff is symmetric under input swap

*For any* two Netlist_Models A and B, the report of diff(B, A) has A's added entries as
removed, A's removed entries as added, and every rewired entry's net pair reversed relative
to diff(A, B).

**Validates: Requirements 6.9**

### Property 7: Topology mode is invariant under consistent renaming

*For any* Netlist_Model and any injective renaming of its component designators, diffing the
original against the renamed model in topology mode returns an empty report.

**Validates: Requirements 6.2, 6.10**

### Property 8: Audit findings are sorted

*For any* Netlist_Model and rule table, the findings returned by `audit` are ordered by
severity (error, then warn, then info) and then by rule id.

**Validates: Requirements 7.12**

### Property 9: Changed-nets filter never widens results

*For any* Netlist_Model, rule table and set of changed nets, every finding returned by the
filtered audit touches at least one net in that set, and the filtered findings are a subset
of the unfiltered findings.

**Validates: Requirements 7.10**

### Property 10: ASCII view uses only printable ASCII

*For any* Netlist_Model and any existing component or net selection, every character of the
generated ASCII view has a code point in the printable ASCII range or is a newline.

**Validates: Requirements 19.6**

## Error Handling

- **Core returns, never throws.** Every core entry point returns `Result<T>`. Null,
  undefined and empty input yield `EMPTY`; unknown formats yield `UNKNOWN_FORMAT`; parse
  faults yield `UNCLOSED_BLOCK`, `UNBALANCED_PARENS` or `PARSE` with a line number where
  known (Requirements 3.4, 3.5, 3.8, 15.1). A zero-component model is valid, not an error
  (15.2).
- **Warnings are data, not exceptions.** Dangling pin references and skipped audit values
  travel in the `warnings` array so parsing continues (1.7).
- **Desktop I/O errors are surfaced, never swallowed.** Missing files show the path (3.6);
  locked files retry 5×200 ms before erroring (3.7); unwritable stores and report paths show
  the directory/path plus the system message (5.11, 18.5); a changed file that fails to
  parse shows the error and keeps existing snapshots (5.9). Every caught error is logged and
  either displayed or propagated (15.6).
- **Atomic writes.** Snapshots are written to a temp file and renamed into place so an
  interrupted write never leaves a partial snapshot (15.5).
- **MCP and CLI errors.** MCP tools return tool errors for a missing/empty store (naming the
  expected directory) and for unknown sequence numbers (listing available ones) (9.7, 9.8).
  CLI tools write errors to stderr and exit non-zero, with exit code 2 when an error-severity
  finding is present (10.5, 10.6).
- **Notifications degrade gracefully.** If the OS rejects a notification, the app logs it and
  shows the text in-window (11.4).

## Testing Strategy

The core is a set of pure functions over structured input, which is exactly where
property-based testing earns its keep: parsers, a canonical serializer, a diff algebra and
an audit function all have universal properties over a large input space. Property tests use
**fast-check**; example and integration tests use **vitest**. Property-based testing is
applied to the core engine; the Electron, snapshot-store and watcher layers (side effects
and I/O wiring) use example-based unit tests and mocks instead.

### Unit tests (vitest)

- Protel parser, KiCad parser, format detector, SPICE generator, diff engine, audit engine —
  representative inputs, edge cases and error conditions (Requirement 17.1).
- Both workspace sample files parse without error and produce a model (1.8), and the diff of
  version A against version B reports net `IO1` losing pin `R13-1` and component `R13`
  removed (6.12, 17.6).
- Snapshot store and watcher: mock the file system; verify hash-skip, atomic rename, corrupt-
  file skip and watcher `.close()`.
- MCP tools and CLI tools: example inputs covering success and the error/exit-code paths.

### Property tests (fast-check, ≥100 iterations each)

Each property test is tagged `Feature: spice-rewind, Property {n}: {property text}` and maps
to a correctness property above. A shared arbitrary generates random `NetlistModel`s
(components, nets, pins, ground/auto/power nets).

| Property test | Design property | Validates |
|---|---|---|
| Ordering invariance of SPICE output | Property 1 | 4.4 / 17.2 |
| Reparse idempotence | Property 2 | 4.6 / 17.3 |
| Ground nets collapse to `0` | Property 3 | 4.3 |
| Every field is a single token | Property 4 | 4.8 |
| Self-diff is empty (both modes) | Property 5 | 6.8 |
| Diff symmetry under swap | Property 6 | 6.9 / 17.4 |
| Topology rename invariance | Property 7 | 6.2, 6.10 / 17.5 |
| Audit findings sorted | Property 8 | 7.12 |
| Changed-nets filter is a subset | Property 9 | 7.10 |
| ASCII view is printable ASCII | Property 10 | 19.6 |

### Performance test

A generated ~4500-line Protel netlist runs parse → generate → diff → audit and asserts the
combined time is under 1000 ms (Requirements 16.1, 17.7).

## Project Directory Structure

```
spice-rewind/
  package.json
  tsconfig.json                 # base
  tsconfig.core.json            # core: no DOM/Node libs, enforces purity
  vite.config.ts                # web + renderer build
  electron-builder.yml          # portable Windows .exe
  LICENSE                       # MIT (Requirement 13.6)
  README.md
  .kiro/
    hooks/                      # on-save netlist hook (Requirement 18)
    settings/mcp.json           # registers the MCP server
  src/
    core/                       # pure TypeScript engine
      types.ts  detect.ts  parse.ts  parseProtel.ts  parseKicad.ts
      generateSpice.ts  diff.ts  audit.ts  asciiView.ts  aiPack.ts
      naturalSort.ts  rules.ts
    node/                       # Node-only side effects
      snapshotStore.ts  watcher.ts  worker.ts
    cli/
      eda2spice.ts  spicediff.ts  spiceaudit.ts
    mcp/
      server.ts
    main/                       # Electron main + preload
      main.ts  preload.ts  notify.ts
    renderer/                   # React amber-CRT UI
      App.tsx  panes/  i18n/  styles/crt.css
    web/
      index.html  main.tsx  samples/
  test/
    unit/  property/  perf/  fixtures/
```

## Design Decisions and Rationale

- **Pure core, thin adapters.** One tested engine behind four channels; it runs in a
  browser, in Node and in a worker without change. Trade-off: results must stay
  serializable, which rules out passing classes/closures across boundaries — acceptable
  since plain objects also simplify JSON snapshots.
- **Content-derived canonical form over schema validation.** Determinism comes from deriving
  every ordering from content (natural sort of designators, numeric pin order, pin-set net
  identity) rather than trusting input order. This is what makes ordering invariance and
  idempotence hold as properties rather than hopes.
- **Topology identity by pin-set, not auto-net name.** EDA tools renumber `$1N…` nets freely;
  binding signatures to pin membership is what lets topology mode ignore cosmetic
  renumbering.
- **chokidar `awaitWriteFinish` for debounce.** Reuses a battle-tested stability window
  instead of a hand-rolled timer, and its promise-returning `.close()` fits the
  clean-shutdown requirement.
- **Worker thread for processing.** Keeps the UI responsive on large files without moving
  logic out of the shared core.
```
