# Tech Stack and Conventions

## Stack

- Language: TypeScript (ES modules, `"type": "module"`)
- Desktop: Electron (main + preload, `contextIsolation: true`, `nodeIntegration: false`), packaged with electron-builder as a portable Windows `.exe`
- UI: React + Vite (shared by renderer and web demo)
- Tests: vitest (unit), fast-check (property tests)
- File watching: chokidar (`awaitWriteFinish` ~500 ms; `.close()` on shutdown)
- MCP: `@modelcontextprotocol/sdk` (`McpServer` + `StdioServerTransport`, Zod input schemas)

Versions currently declared in `package.json`: react/react-dom ^19.3.1, @vitejs/plugin-react ^6.3.1, vite ^8.4.1, typescript ^7.0.2, vitest ^5.1.2, fast-check ^4.11.0. electron ^45.6.0, electron-builder ^26.18.0, chokidar ^6.0.0, `@modelcontextprotocol/sdk` ^1.32.2 and zod ^4.6.7 are also declared; check `package.json` before adding and do not guess versions.

## Pure-core rule

- `src/core/` imports nothing from Node (`fs`, `path`, ...), Electron, `src/node/`, or the DOM. It is checked by `tsconfig.core.json` (no DOM/Node libs).
- Core functions take strings and plain serializable objects and return plain objects.
- Every core entry point returns `Result<T>` (`{ ok: true, value, warnings } | { ok: false, error, warnings }`) and never throws, including for null/undefined/empty input.
- Warnings are data in `warnings`, not exceptions.
- Output must be deterministic: derive ordering from content (Natural_Sort of designators, numeric pin order, pin-set identity for auto nets), never from input order.

## Error handling

- No empty `catch`. Log and display or propagate every caught error.
- Release watchers, handles and timers in `finally`/shutdown paths.
- Snapshot writes: temp file then `rename`.
- External programs (`kicad-cli`, the JLC EDA client) run only from `src/node/kicadCli.ts` and `src/node/jlcCli.ts` via `execFile` (no shell, fixed argument list, timeout, temp output directory). Failures map to error codes, never to silent fallbacks.

## Windows notes

- Shell is PowerShell. Invoke npm as `npm.cmd` (e.g. `npm.cmd install`, `npm.cmd run typecheck`) to avoid execution-policy problems with `npm.ps1`.
- Run tests with `vitest --run` (or `npm.cmd test`); never plain `vitest`, which starts watch mode and does not exit.
- If the Electron binary download is slow or blocked, set a mirror, e.g. `$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"` before install.
- Netlist samples use CRLF and UTF-8 (with CJK text); preserve both when reading.

## Test conventions

- Unit tests: vitest, under `test/unit/`.
- Property tests: fast-check, under `test/property/`, at least 100 runs each (`numRuns >= 100`).
- Tag each property test with `Feature: spice-rewind, Property {n}: {property text}` and add `**Validates: Requirements X.Y**`.
- Performance test under `test/perf/`: parse + generate + diff + audit of a ~4500-line Protel netlist in under 1000 ms.
- Do not use mocks to make core tests pass; mock the file system only for node-layer tests.

## Scripts (package.json)

`test` = `vitest --run`; `typecheck` = `tsc -p tsconfig.json --noEmit && tsc -p tsconfig.core.json --noEmit`; `build:web` = `vite build`.
