import { builtinModules } from "node:module";
import { defineConfig } from "vite";

// Electron bundles. Default mode: dist/main/main.js + dist/main/worker.js (ESM).
// `--mode preload`: dist/main/preload.cjs (CommonJS, required by sandboxed preloads).
// Pure-JS dependencies (chokidar, ...) are bundled so packaging needs no node_modules.
const external = [
  "electron",
  ...builtinModules,
  ...builtinModules.map((m) => `node:${m}`),
];

export default defineConfig(({ mode }) => {
  const preload = mode === "preload";
  return {
    ssr: { noExternal: true },
    build: {
      ssr: true,
      outDir: "dist/main",
      emptyOutDir: !preload,
      target: "node22",
      sourcemap: true,
      rollupOptions: {
        external,
        input: preload
          ? { preload: "src/main/preload.ts" }
          : { main: "src/main/main.ts", worker: "src/node/worker.ts" },
        output: preload
          ? { format: "cjs", entryFileNames: "[name].cjs" }
          : { format: "es", entryFileNames: "[name].js", chunkFileNames: "chunks/[name]-[hash].js" },
      },
    },
  };
});
