import { spawnSync } from 'node:child_process';

// Build the CLI bundles once before all test files (avoids concurrent Vite builds).
export default function setup(): void {
  const r = spawnSync(
    process.execPath,
    ['node_modules/vite/bin/vite.js', 'build', '-c', 'vite.cli.config.ts'],
    { encoding: 'utf8' },
  );
  if (r.status !== 0) throw new Error(`CLI build failed: ${r.stdout}${r.stderr}`);
}
