// Runs only on the Windows CI machine after KiCad was installed there (SR_EXPECT_KICAD=1): proves that a fresh
// install is found through the installer's registry entry and that a real schematic exports and parses.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseNetlist } from '../../src/core/index';
import { registryInstallDirs } from '../../src/node/installLocations';
import { checkKicadCli, exportKicadNetlist, findKicadCli } from '../../src/node/kicadCli';

const EXPECT = process.env.SR_EXPECT_KICAD === '1';

/** Up to `max` schematic files below `dir` (depth-first, small depth). */
function findSchematics(dir: string, max: number, depth = 0, out: string[] = []): string[] {
  if (depth > 6 || out.length >= max || !existsSync(dir)) return out;
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const n of names) {
    if (out.length >= max) break;
    const p = join(dir, n);
    let st;
    try {
      st = statSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) findSchematics(p, max, depth + 1, out);
    else if (/\.kicad_sch$/i.test(n) && existsSync(p.replace(/\.kicad_sch$/i, '.kicad_pro'))) out.push(p);
  }
  return out;
}

describe.runIf(EXPECT)('KiCad on a fresh Windows machine (CI)', () => {
  it('finds kicad-cli through the registry, checks it and exports a demo schematic', async () => {
    const dirs = await registryInstallDirs();
    const found = findKicadCli({ installDirs: dirs });
    expect(found, `registry dirs: ${dirs.join(' ; ')}`).not.toBeNull();
    const cli = found?.path ?? '';
    const checked = await checkKicadCli(cli);
    expect(checked.ok, JSON.stringify(checked)).toBe(true);

    // KiCad's installer ships demo projects next to bin\ (share\kicad\demos); export one if it is there.
    const root = dirname(dirname(cli));
    const demos = findSchematics(join(root, 'share', 'kicad', 'demos'), 1);
    console.log(`kicad-cli: ${cli} (${found?.source}); demo: ${demos[0] ?? 'none'}`);
    if (demos[0]) {
      const r = await exportKicadNetlist(cli, demos[0]);
      expect(r.ok, JSON.stringify(r).slice(0, 400)).toBe(true);
      if (r.ok) {
        const parsed = parseNetlist(r.value, 'demo.kicad_sch');
        expect(parsed.ok).toBe(true);
        if (parsed.ok) expect(parsed.value.components.length).toBeGreaterThan(0);
      }
    }
  }, 180_000);
});