// Post-processing for GitHub Pages: .nojekyll + 404.html fallback in dist/web.
import { copyFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const dir = join(import.meta.dirname, "..", "dist", "web");
const index = join(dir, "index.html");
if (!existsSync(index)) {
  console.error(`postbuildPages: ${index} not found; run vite build first.`);
  process.exit(1);
}
writeFileSync(join(dir, ".nojekyll"), "");
copyFileSync(index, join(dir, "404.html"));
console.log("postbuildPages: wrote .nojekyll and 404.html");
