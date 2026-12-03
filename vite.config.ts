import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Web demo build (Requirement 13). Renderer build for Electron is added later.
export default defineConfig({
  root: "src/web",
  base: "./",
  plugins: [react()],
  build: {
    outDir: "../../dist/web",
    emptyOutDir: true,
  },
});
