# Project Structure

```
spice-rewind/
  package.json
  tsconfig.json                 # base
  tsconfig.core.json            # core: no DOM/Node libs, enforces purity
  vite.config.ts                # web + renderer build
  electron-builder.yml          # portable Windows .exe
  LICENSE                       # MIT
  README.md
  .kiro/
    hooks/                      # on-save netlist hook
    settings/mcp.json           # registers the MCP server
  src/
    core/                       # pure TypeScript engine
      types.ts  detect.ts  parse.ts  parseProtel.ts  parseKicad.ts
      generateSpice.ts  diff.ts  audit.ts  asciiView.ts  aiPack.ts
      naturalSort.ts  rules.ts
    node/                       # Node-only side effects
      snapshotStore.ts  watcher.ts  worker.ts  kicadCli.ts  kicadProject.ts  jlcCli.ts  jlcProject.ts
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

## Dependency rule

- `src/core/` imports nothing from `src/node/`, `electron`, `fs`, `path` or the DOM.
- The dependency arrow only points toward the core: `cli`, `mcp`, `main`, `renderer`, `web` and `node` may import `core`; `core` imports none of them.
- `renderer` and `web` never touch `fs` or `require`; the renderer reaches Node features only through the `contextBridge` preload and IPC.
- Parsing, generation, diff and audit run in a `worker_thread` (`src/node/worker.ts`) spawned by the Electron main process.

## Keep

- `.kiro/` must never be listed in any ignore file.
- Sample netlists in the workspace root are the source for `test/fixtures/` and `src/web/samples/`.
