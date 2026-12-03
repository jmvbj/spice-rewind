import { existsSync } from "node:fs";
import { defineConfig } from "vite";

// CLI build: bundles each existing src/cli/<tool>.ts into dist/cli/<tool>.js (Node ESM).
const tools = ["eda2spice", "spicediff", "spiceaudit"].filter((t) =>
  existsSync(`src/cli/${t}.ts`),
);

export default defineConfig({
  build: {
    ssr: true,
    outDir: "dist/cli",
    emptyOutDir: true,
    target: "node20",
    rollupOptions: {
      input: Object.fromEntries(tools.map((t) => [t, `src/cli/${t}.ts`])),
      output: {
        format: "es",
        entryFileNames: "[name].js",
        banner: "#!/usr/bin/env node",
      },
    },
  },
});
