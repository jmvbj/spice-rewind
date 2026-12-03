import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { audit } from '../../src/core/audit';
import { parseNetlist } from '../../src/core/index';
import { DEFAULT_RULES } from '../../src/core/rules';
import {
  checkKicadCli,
  exportKicadNetlist,
  findKicadCli,
  normalizeKicadNetlist,
  type FsDeps,
  type RunFn,
  type RunResult,
} from '../../src/node/kicadCli';

const ok = (stdout = '', stderr = ''): RunResult => ({ code: 0, stdout, stderr, timedOut: false });

/** A fake file system: `dirs` maps a directory to its entry names, `files` lists existing files and roots. */
function fakeFs(files: string[], dirs: Record<string, string[]> = {}): FsDeps {
  const set = new Set(files);
  return { exists: (p) => set.has(p), readDir: (p) => dirs[p] ?? [] };
}

describe('normalizeKicadNetlist', () => {
  it('replaces the date line so two exports of one design are identical', () => {
    const a = '(export\n\t(version "E")\n\t(design\n\t\t(date "2026-12-03T22:20:42")\n\t\t(tool "Eeschema 10.0.1")\n\t)\n)';
    const b = a.replace('22:20:42', '23:59:59');
    expect(normalizeKicadNetlist(a)).toBe(normalizeKicadNetlist(b));
    expect(normalizeKicadNetlist(a)).toContain('(date "")');
    expect(normalizeKicadNetlist(a)).toContain('(tool "Eeschema 10.0.1")');
  });
  it('leaves text without a date line alone', () => {
    expect(normalizeKicadNetlist('(export)')).toBe('(export)');
  });
});

describe('findKicadCli', () => {
  const win = 'win32' as const;

  it('prefers the saved path when the file exists, and ignores it when it does not', () => {
    const fs = fakeFs(['E:\\tools\\kicad-cli.exe', 'C:\\Program Files\\KiCad\\9.0\\bin\\kicad-cli.exe'], {
      'C:\\Program Files': ['KiCad'],
      'C:\\Program Files\\KiCad': ['9.0'],
    });
    const env = { ProgramFiles: 'C:\\Program Files', PATH: '' };
    expect(findKicadCli({ savedPath: 'E:\\tools\\kicad-cli.exe', env, deps: fs, platform: win })).toEqual({
      path: 'E:\\tools\\kicad-cli.exe',
      source: 'setting',
    });
    expect(findKicadCli({ savedPath: 'E:\\gone\\kicad-cli.exe', env, deps: fs, platform: win })?.source).toBe('installed');
  });

  it('finds it on PATH', () => {
    const fs = fakeFs(['F:\\bin\\kicad-cli.exe']);
    const env = { PATH: ['C:\\Windows', 'F:\\bin\\'].join(delimiter) };
    expect(findKicadCli({ env, deps: fs, platform: win })).toEqual({ path: 'F:\\bin\\kicad-cli.exe', source: 'path' });
  });

  it('prefers the newest version below Program Files', () => {
    const fs = fakeFs(
      ['C:\\Program Files\\KiCad\\8.0\\bin\\kicad-cli.exe', 'C:\\Program Files\\KiCad\\10.0\\bin\\kicad-cli.exe', 'C:\\Program Files\\KiCad\\9.0\\bin\\kicad-cli.exe'],
      { 'C:\\Program Files': ['Common Files', 'KiCad'], 'C:\\Program Files\\KiCad': ['8.0', '10.0', '9.0'] },
    );
    const found = findKicadCli({ env: { ProgramFiles: 'C:\\Program Files', PATH: '' }, deps: fs, platform: win });
    expect(found?.path).toBe('C:\\Program Files\\KiCad\\10.0\\bin\\kicad-cli.exe');
  });

  it('falls back to a KiCad folder in the root of a drive', () => {
    const fs = fakeFs(['C:\\', 'D:\\', 'D:\\Kicad\\bin\\kicad-cli.exe'], { 'C:\\': ['Windows'], 'D:\\': ['Games', 'Kicad'] });
    expect(findKicadCli({ env: { PATH: '' }, deps: fs, platform: win })).toEqual({
      path: 'D:\\Kicad\\bin\\kicad-cli.exe',
      source: 'installed',
    });
  });

  it('returns null when nothing is installed', () => {
    expect(findKicadCli({ env: { PATH: '' }, deps: fakeFs(['C:\\'], { 'C:\\': ['Windows'] }), platform: win })).toBeNull();
  });
});

describe('checkKicadCli', () => {
  const helpOk = 'Usage: export netlist [--help] [--output OUTPUT_FILE] INPUT_FILE\nExport a netlist';

  it('reads the version and confirms that netlists can be exported', async () => {
    const run: RunFn = async (_f, args) => (args[0] === 'version' ? ok('10.0.1\n') : ok(helpOk));
    expect(await checkKicadCli('kicad-cli.exe', run)).toEqual({ ok: true, value: { path: 'kicad-cli.exe', version: '10.0.1' } });
  });

  it.each([
    ['EACCES', 'NOT_EXECUTABLE'],
    ['EPERM', 'NOT_EXECUTABLE'],
    ['UNKNOWN', 'NOT_EXECUTABLE'],
    ['ENOENT', 'NOT_FOUND'],
  ])('maps the start error %s to %s', async (errno, code) => {
    const run: RunFn = async () => ({ code: null, stdout: '', stderr: '', timedOut: false, errno });
    const r = await checkKicadCli('C:\\k\\kicad-cli.exe', run);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe(code);
      expect(r.error.message).toContain('kicad-cli.exe');
    }
  });

  it('reports a timeout', async () => {
    const run: RunFn = async () => ({ code: null, stdout: '', stderr: '', timedOut: true });
    const r = await checkKicadCli('kicad-cli.exe', run);
    expect(!r.ok && r.error.code).toBe('TIMEOUT');
  });

  it('reports TOO_OLD when the netlist command is unknown', async () => {
    const run: RunFn = async (_f, args) =>
      args[0] === 'version' ? ok('6.0.11\n') : { code: 1, stdout: '', stderr: 'Unknown command', timedOut: false };
    const r = await checkKicadCli('kicad-cli.exe', run);
    expect(!r.ok && r.error.code).toBe('TOO_OLD');
    expect(!r.ok && r.error.detail).toBe('6.0.11');
  });
});

describe('exportKicadNetlist', () => {
  let tmp: string;
  let project: string;
  let sch: string;
  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), 'sr-kicad-'));
    project = join(tmp, 'project');
    sch = join(project, 'board.kicad_sch');
    await rm(project, { recursive: true, force: true });
    await import('node:fs/promises').then((fs) => fs.mkdir(project));
    await writeFile(sch, '(kicad_sch)');
  });
  afterEach(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  const writer =
    (content: string, seen?: { args?: readonly string[]; file?: string }): RunFn =>
    async (file, args) => {
      if (seen) {
        seen.args = args;
        seen.file = file;
      }
      await writeFile(args[args.indexOf('-o') + 1] as string, content);
      return ok();
    };

  it('runs kicad-cli with a fixed argument list, returns the normalized text and cleans up', async () => {
    const seen: { args?: readonly string[]; file?: string } = {};
    const tempRoot = join(tmp, 'temp');
    await import('node:fs/promises').then((fs) => fs.mkdir(tempRoot));
    const r = await exportKicadNetlist('C:\\k\\kicad-cli.exe', sch, {
      run: writer('(export\n\t(date "2026-01-01T00:00:00")\n)', seen),
      tempRoot,
    });
    expect(r).toEqual({ ok: true, value: '(export\n\t(date "")\n)' });
    expect(seen.file).toBe('C:\\k\\kicad-cli.exe');
    expect(seen.args?.slice(0, 5)).toEqual(['sch', 'export', 'netlist', '--format', 'kicadsexpr']);
    expect(seen.args?.[5]).toBe('-o');
    expect(seen.args?.[7]).toBe(sch);
    // The output goes to a temporary directory, which is gone afterwards; the project is untouched.
    expect(seen.args?.[6]?.startsWith(tempRoot)).toBe(true);
    expect(await readdir(tempRoot)).toEqual([]);
    expect(await readdir(project)).toEqual(['board.kicad_sch']);
  });

  it('cleans up the temporary directory when the export fails', async () => {
    const tempRoot = join(tmp, 'temp');
    await import('node:fs/promises').then((fs) => fs.mkdir(tempRoot));
    const run: RunFn = async () => ({ code: 2, stdout: '', stderr: 'Error: cannot load schematic\nline two', timedOut: false });
    const r = await exportKicadNetlist('kicad-cli.exe', sch, { run, tempRoot });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('EXPORT_FAILED');
      expect(r.error.detail).toContain('cannot load schematic');
    }
    expect(await readdir(tempRoot)).toEqual([]);
  });

  it('reports a missing schematic, a timeout, a start error and empty output', async () => {
    const ran: string[] = [];
    const never: RunFn = async () => {
      ran.push('ran');
      return ok();
    };
    const missing = await exportKicadNetlist('k', join(project, 'nope.kicad_sch'), { run: never });
    expect(!missing.ok && missing.error.code).toBe('NO_SCHEMATIC');
    expect(ran).toEqual([]);

    const timeout = await exportKicadNetlist('k', sch, { run: async () => ({ code: null, stdout: '', stderr: '', timedOut: true }) });
    expect(!timeout.ok && timeout.error.code).toBe('TIMEOUT');

    const denied = await exportKicadNetlist('k', sch, { run: async () => ({ code: null, stdout: '', stderr: '', timedOut: false, errno: 'EPERM' }) });
    expect(!denied.ok && denied.error.code).toBe('NOT_EXECUTABLE');

    const empty = await exportKicadNetlist('k', sch, { run: writer('   \n') });
    expect(!empty.ok && empty.error.code).toBe('EMPTY_OUTPUT');

    const nothing = await exportKicadNetlist('k', sch, { run: async () => ok() });
    expect(!nothing.ok && nothing.error.code).toBe('EMPTY_OUTPUT');
  });

  it('passes the timeout to the runner', async () => {
    let seen = 0;
    await exportKicadNetlist('k', sch, {
      timeoutMs: 1234,
      run: async (_f, args, o) => {
        seen = o.timeoutMs;
        await writeFile(args[args.indexOf('-o') + 1] as string, '(export)');
        return ok();
      },
    });
    expect(seen).toBe(1234);
  });
});

// Real KiCad: runs only on a computer that has kicad-cli and the local test project.
const REAL_CLI = findKicadCli()?.path;
const REAL_SCH = join(__dirname, '..', '..', 'local-test', 'kicad-esp', 'esp.kicad_sch');
const realAvailable = Boolean(REAL_CLI) && existsSync(REAL_SCH);

describe.skipIf(!realAvailable)('with a real kicad-cli and project', () => {
  it('exports, parses and audits a real KiCad 10 project without KiCad-specific noise', async () => {
    const info = await checkKicadCli(REAL_CLI as string);
    expect(info.ok).toBe(true);
    const r = await exportKicadNetlist(REAL_CLI as string, REAL_SCH);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toContain('(date "")');
    const parsed = parseNetlist(r.value, 'esp.kicad_sch');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.format).toBe('kicad');
    expect(parsed.value.components.length).toBeGreaterThan(50);
    const findings = audit(parsed.value, DEFAULT_RULES);
    expect(findings.some((f) => f.message.includes('unconnected-('))).toBe(false);
    expect(findings.some((f) => f.key === 'unconnectedPins')).toBe(true);
    // Two exports of an unchanged project are byte-identical after normalization.
    const again = await exportKicadNetlist(REAL_CLI as string, REAL_SCH);
    expect(again.ok && again.value).toBe(r.value);
  }, 60000);
});

describe('findKicadCli with install folders from the registry', () => {
  const win = 'win32' as const;
  it('finds KiCad in a folder that is not under Program Files or a drive root', () => {
    const fs = fakeFs(['E:\\Software\\Tools\\KiCad\\bin\\kicad-cli.exe']);
    expect(findKicadCli({ deps: fs, env: {}, platform: win, installDirs: ['D:\\other\\', 'E:\\Software\\Tools\\KiCad\\'] })).toEqual({
      path: 'E:\\Software\\Tools\\KiCad\\bin\\kicad-cli.exe',
      source: 'installed',
    });
  });
  it('ignores install folders without kicad-cli and still prefers the saved path', () => {
    const fs = fakeFs(['E:\\mine\\kicad-cli.exe', 'D:\\K\\bin\\kicad-cli.exe']);
    expect(findKicadCli({ deps: fs, env: {}, platform: win, installDirs: ['C:\\nothing'] })).toBeNull();
    expect(findKicadCli({ savedPath: 'E:\\mine\\kicad-cli.exe', deps: fs, env: {}, platform: win, installDirs: ['D:\\K'] })?.source).toBe('setting');
  });
});

describe('real registry', () => {
  it('lists install folders from the uninstall entries, and finds every installed client in them', async () => {
    const { registryInstallDirs } = await import('../../src/node/installLocations');
    const dirs = await registryInstallDirs();
    expect(Array.isArray(dirs)).toBe(true);
    for (const d of dirs) expect(typeof d).toBe('string');
    // On a computer where KiCad is installed by its installer, its folder is among them.
    const withKicad = dirs.filter((d) => existsSync(join(d, 'bin', 'kicad-cli.exe')));
    if (process.platform === 'win32' && withKicad.length > 0) {
      expect(findKicadCli({ env: {}, installDirs: dirs })?.path.toLowerCase()).toContain('kicad-cli.exe');
    }
  });
});