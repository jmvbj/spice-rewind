import { defineConfig } from "vite";

// MCP build: bundles src/mcp/server.ts (plus the SDK and zod) into dist/mcp/server.js (Node ESM).
export default defineConfig({
  ssr: { noExternal: true },
  build: {
    ssr: "src/mcp/server.ts",
    outDir: "dist/mcp",
    emptyOutDir: true,
    target: "node20",
    rollupOptions: {
      output: { format: "es", entryFileNames: "server.js" },
    },
  },
});
