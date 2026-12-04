// Deletes the given folders before a build, so files of older builds never end up in a package.
//
// Why not fs.rmSync(dir, { recursive: true }) (which Vite's emptyOutDir also uses): with Node 24.12 on
// Windows it returns without error but deletes nothing when the path contains non-ASCII characters
// (this repository lives in a folder with a Chinese name). Removing entry by entry works, and the
// result is checked so a failure stops the build instead of shipping stale files.
import { existsSync, lstatSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

function removeTree(path) {
  const st = lstatSync(path);
  if (st.isDirectory()) {
    for (const name of readdirSync(path)) removeTree(join(path, name));
    rmdirSync(path);
  } else {
    unlinkSync(path);
  }
}

for (const dir of process.argv.slice(2)) {
  if (!existsSync(dir)) continue;
  removeTree(dir);
  if (existsSync(dir)) {
    console.error(`cleanDirs: ${dir} could not be removed`);
    process.exit(1);
  }
}