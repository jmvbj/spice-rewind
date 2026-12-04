import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseNetlist } from '../../src/core/index';
import {
  EXPORT_SCRIPT,
  checkJlcCli,
  decodeRegOutput,
  exportJlcNetlist,
  findJlcCli,
  isJlcExportBusy,
  isJlcProjectFile,
  parseRegValues,
} from '../../src/node/jlcCli';
import type { RegQueryFn } from '../../src/node/jlcCli';
import type { FsDeps, RunFn, RunResult } from '../../src/node/kicadCli';

const ok = (stdout = '', stderr = ''): RunResult => ({ code: 0, stdout, stderr, timedOut: false });
const envelope = (value: unknown): RunResult => ok(`\r\n${JSON.stringify({ ok: true, value, logs: [], durationMs: 1 })}\n`);

function fakeFs(files: string[], dirs: Record<string, string[]> = {}): FsDeps {
  const set = new Set(files);
  return { exists: (p) => set.has(p), readDir: (p) => dirs[p] ?? [] };
}

describe('project file names', () => {
  it('recognizes the three JLC project extensions', () => {
    expect(isJlcProjectFile('a.eprj')).toBe(true);
    expect(isJlcProjectFile('A.EPRJ2')).toBe(true);
    expect(isJlcProjectFile('folder/a.eprj3')).toBe(true);
    expect(isJlcProjectFile('a.epro2')).toBe(false);
    expect(isJlcProjectFile('a.net')).toBe(false);
  });
});

describe('registry output', () => {
  const sample = [
    '',
    'HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{AE7E}_is1',
    '    InstallLocation    REG_SZ    D:\\lceda-pro\\',
    '    Inno Setup: App Path    REG_SZ    D:\\lceda-pro',
    '    Other    REG_SZ    x',
    'HKEY_LOCAL_MACHINE\\SOFTWARE\\X',
    '    InstallLocation    REG_EXPAND_SZ    "C:\\Program Files\\X"',
    '    InstallLocation    REG_SZ    ',
  ].join('\r\n');
  it('reads the values of one name, with and without quotes, and skips empty ones', () => {
    expect(parseRegValues(sample, 'InstallLocation')).toEqual(['D:\\lceda-pro\\', 'C:\\Program Files\\X']);
    expect(parseRegValues(sample, 'Inno Setup: App Path')).toEqual(['D:\\lceda-pro']);
    expect(parseRegValues('', 'InstallLocation')).toEqual([]);
  });
  it('decodes UTF-8 and falls back to GBK', () => {
    expect(decodeRegOutput(Buffer.from('D:\\立创', 'utf8'))).toBe('D:\\立创');
    // GBK bytes of 嘉立创: not valid UTF-8
    expect(decodeRegOutput(Buffer.from([0xbc, 0xce, 0xc1, 0xa2, 0xb4, 0xb4]))).toBe('嘉立创');
  });
});

describe('findJlcCli', () => {
  const win = 'win32' as const;
  const noReg: RegQueryFn = async () => '';

  it('prefers the saved path when it exists and ignores it when it does not', async () => {
    const fs = fakeFs(['E:\\x\\lceda-pro.exe']);
    expect(await findJlcCli({ savedPath: 'E:\\x\\lceda-pro.exe', deps: fs, env: {}, platform: win, regQuery: noReg })).toEqual({
      path: 'E:\\x\\lceda-pro.exe',
      source: 'setting',
    });
    expect(await findJlcCli({ savedPath: 'E:\\gone.exe', deps: fakeFs([]), env: {}, platform: win, regQuery: noReg })).toBeNull();
  });

  it('finds the client on PATH under either name', async () => {
    const fs = fakeFs(['C:\\Tools\\easyeda-pro.exe']);
    const r = await findJlcCli({ deps: fs, env: { PATH: `C:\\a;C:\\Tools` }, platform: win, regQuery: noReg });
    expect(r).toEqual({ path: 'C:\\Tools\\easyeda-pro.exe', source: 'path' });
  });

  it('finds an install folder that the installer registered, wherever it is', async () => {
    const reg: RegQueryFn = async (hive, name) =>
      hive === 'HKLM32' && name === 'InstallLocation' ? '    InstallLocation    REG_SZ    F:\\My Apps\\EDA\\\r\n' : '';
    const fs = fakeFs(['F:\\My Apps\\EDA\\lceda-pro.exe']);
    expect(await findJlcCli({ deps: fs, env: {}, platform: win, regQuery: reg })).toEqual({
      path: 'F:\\My Apps\\EDA\\lceda-pro.exe',
      source: 'registry',
    });
  });

  it('uses the Inno Setup app path and the per-user registry view too', async () => {
    const reg: RegQueryFn = async (hive, name) => (hive === 'HKCU' && name === 'Inno Setup: App Path' ? '    Inno Setup: App Path    REG_SZ    C:\\Users\\u\\AppData\\Local\\Programs\\LCEDA\r\n' : '');
    const fs = fakeFs(['C:\\Users\\u\\AppData\\Local\\Programs\\LCEDA\\lceda-pro.exe']);
    expect((await findJlcCli({ deps: fs, env: {}, platform: win, regQuery: reg }))?.source).toBe('registry');
  });

  it('ignores a registry entry whose folder has no client', async () => {
    const reg: RegQueryFn = async () => '    InstallLocation    REG_SZ    D:\\jlc-assistant\\\r\n';
    expect(await findJlcCli({ deps: fakeFs([]), env: {}, platform: win, regQuery: reg })).toBeNull();
  });

  it('survives a failing registry query and continues with the folder scan', async () => {
    const reg: RegQueryFn = async () => {
      throw new Error('reg.exe blocked');
    };
    const fs = fakeFs(['C:\\', 'D:\\', 'D:\\LCEDA-Pro\\lceda-pro.exe'], { 'D:\\': ['Games', 'LCEDA-Pro'] });
    expect(await findJlcCli({ deps: fs, env: {}, platform: win, regQuery: reg })).toEqual({ path: 'D:\\LCEDA-Pro\\lceda-pro.exe', source: 'folder' });
  });

  it('scans Program Files, the per-user Programs folder and the root of every drive', async () => {
    const env = { ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' };
    const a = fakeFs(['C:\\Program Files\\EasyEDA-Pro\\easyeda-pro.exe'], { 'C:\\Program Files': ['Git', 'EasyEDA-Pro'] });
    expect((await findJlcCli({ deps: a, env, platform: win, regQuery: noReg }))?.path).toBe('C:\\Program Files\\EasyEDA-Pro\\easyeda-pro.exe');
    const b = fakeFs(['C:\\Users\\u\\AppData\\Local\\Programs\\lceda-pro\\lceda-pro.exe'], { 'C:\\Users\\u\\AppData\\Local\\Programs': ['lceda-pro'] });
    expect((await findJlcCli({ deps: b, env, platform: win, regQuery: noReg }))?.source).toBe('folder');
    const c = fakeFs(['E:\\', 'E:\\jlceda\\lceda-pro.exe'], { 'E:\\': ['jlceda'] });
    expect((await findJlcCli({ deps: c, env: {}, platform: win, regQuery: noReg }))?.path).toBe('E:\\jlceda\\lceda-pro.exe');
  });

  it('returns null when nothing is installed', async () => {
    expect(await findJlcCli({ deps: fakeFs(['C:\\']), env: {}, platform: win, regQuery: noReg })).toBeNull();
  });
});

describe('checkJlcCli', () => {
  const help = (first: string, commands = '  open   Open a project\n  invoke   Run code\n  doctor   Probe'): RunFn =>
    async () => ok(`${first}\nUsage:\n${commands}\n`);

  it('accepts a client with the command line and reads its version', async () => {
    const r = await checkJlcCli('x', help('JLCEDA Pro 4.1.123.e61f456f'));
    expect(r).toEqual({ ok: true, value: { path: 'x', version: '4.1.123' } });
  });

  it('rejects a version older than 4.1.70', async () => {
    const r = await checkJlcCli('x', help('JLCEDA Pro 4.1.69.abc'));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('TOO_OLD');
  });

  it('accepts newer major versions and exactly 4.1.70', async () => {
    expect((await checkJlcCli('x', help('EasyEDA Pro 4.1.70.1'))).ok).toBe(true);
    expect((await checkJlcCli('x', help('EasyEDA Pro 5.0.1.1'))).ok).toBe(true);
  });

  it('rejects a client without the open and invoke commands', async () => {
    const r = await checkJlcCli('x', help('JLCEDA Pro 4.1.123.x', '  doctor   Probe'));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('TOO_OLD');
  });

  it('reports TIMEOUT, NOT_FOUND and NOT_EXECUTABLE for the matching failures', async () => {
    const mk = (r: Partial<RunResult>): RunFn => async () => ({ code: null, stdout: '', stderr: '', timedOut: false, ...r });
    const t = await checkJlcCli('x', mk({ timedOut: true }));
    const n = await checkJlcCli('x', mk({ errno: 'ENOENT' }));
    const e = await checkJlcCli('x', mk({ errno: 'EACCES' }));
    expect([t, n, e].map((r) => (r.ok ? 'ok' : r.error.code))).toEqual(['TIMEOUT', 'NOT_FOUND', 'NOT_EXECUTABLE']);
  });
});

/** A scripted client: records every call and answers like the real one. */
function fakeClient(opts: { connected?: boolean; users?: boolean; netlist?: unknown; invokeError?: string; openFails?: boolean } = {}) {
  const calls: string[][] = [];
  let sessions = 0;
  const run: RunFn = async (_file, args) => {
    calls.push([...args]);
    switch (args[0]) {
      case 'doctor':
        return envelope({ connected: opts.connected === true });
      case 'open':
        if (opts.openFails) return { code: 1, stdout: '', stderr: 'OPEN_ERROR: cannot open', timedOut: false };
        sessions++;
        return envelope({ sessionId: `s${sessions}`, headless: true });
      case 'invoke':
        if (opts.invokeError) return { code: 1, stdout: '', stderr: `EXECUTION_ERROR: ${opts.invokeError}`, timedOut: false };
        return envelope(opts.netlist ?? [{ schematic: 'Schematic1', text: 'PROTEL NETLIST 2.0\r\n[\r\nDESIGNATOR\r\nR1\r\n]\r\n' }]);
      case 'session':
        return args[1] === 'list' ? envelope(opts.users ? [{ origin: 'user' }] : [{ origin: 'cli' }]) : envelope({ status: 'closed' });
      case 'stop':
        return envelope('stopping');
      default:
        return ok();
    }
  };
  return { run, calls };
}

describe('exportJlcNetlist', () => {
  let dir: string;
  let project: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'jlc-test-'));
    project = join(dir, '示例 工程.eprj2');
    await writeFile(project, 'sqlite');
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  const leftovers = async (): Promise<string[]> => (await readdir(dir)).filter((n) => n.startsWith('spice-rewind-jlc-'));

  it('opens a hidden copy, runs the fixed script, closes the session, stops the client and removes the copy', async () => {
    const c = fakeClient();
    const r = await exportJlcNetlist('lceda-pro.exe', project, { run: c.run, tempRoot: dir });
    expect(r).toEqual({ ok: true, value: [{ schematic: 'Schematic1', text: 'PROTEL NETLIST 2.0\r\n[\r\nDESIGNATOR\r\nR1\r\n]\r\n' }] });
    expect(c.calls.map((a) => a[0] + (a[0] === 'session' ? ` ${a[1]}` : ''))).toEqual(['doctor', 'open', 'invoke', 'session close', 'session list', 'stop']);
    const open = c.calls[1] ?? [];
    expect(open).toContain('--headless');
    const opened = open[open.indexOf('--path') + 1] ?? '';
    expect(opened).not.toContain('\\');
    expect(opened).not.toBe(project.replace(/\\/g, '/'));
    expect(opened.endsWith('/project.eprj2')).toBe(true);
    expect(c.calls[3]).toContain('s1');
    expect(await leftovers()).toEqual([]);
    expect(isJlcExportBusy()).toBe(false);
  });

  it('does nothing when the editor is already running', async () => {
    const c = fakeClient({ connected: true });
    const r = await exportJlcNetlist('x', project, { run: c.run, tempRoot: dir });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('EDITOR_RUNNING');
    expect(c.calls.map((a) => a[0])).toEqual(['doctor']);
    expect(await leftovers()).toEqual([]);
  });

  it('does not stop the client when the user has a window open', async () => {
    const c = fakeClient({ users: true });
    const r = await exportJlcNetlist('x', project, { run: c.run, tempRoot: dir });
    expect(r.ok).toBe(true);
    expect(c.calls.some((a) => a[0] === 'stop')).toBe(false);
  });

  it('reports a missing project as NO_SCHEMATIC without starting the client', async () => {
    const c = fakeClient();
    const r = await exportJlcNetlist('x', join(dir, 'nope.eprj2'), { run: c.run, tempRoot: dir });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('NO_SCHEMATIC');
    expect(c.calls).toEqual([]);
  });

  it('maps errors of the script and still shuts the client down', async () => {
    for (const [text, code] of [['NO_SCHEMATIC', 'NO_SCHEMATIC'], ['EMPTY_OUTPUT', 'EMPTY_OUTPUT'], ['something else', 'EXPORT_FAILED']] as const) {
      const c = fakeClient({ invokeError: text });
      const r = await exportJlcNetlist('x', project, { run: c.run, tempRoot: dir });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe(code);
      expect(c.calls.at(-1)?.[0]).toBe('stop');
      expect(await leftovers()).toEqual([]);
    }
  });

  it('reports OPEN_FAILED, and cleans up, when the project cannot be opened', async () => {
    const c = fakeClient({ openFails: true });
    const r = await exportJlcNetlist('x', project, { run: c.run, tempRoot: dir });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('OPEN_FAILED');
      expect(r.error.detail).toContain('cannot open');
    }
    expect(c.calls.at(-1)?.[0]).toBe('stop');
    expect(await leftovers()).toEqual([]);
  });

  it('rejects output that is not a Protel netlist', async () => {
    for (const netlist of ['', 'hello', 42, [], [{ schematic: 'S', text: 'hello' }]]) {
      const r = await exportJlcNetlist('x', project, { run: fakeClient({ netlist }).run, tempRoot: dir });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('EMPTY_OUTPUT');
    }
  });

  it('maps a timeout and a blocked start', async () => {
    const timeout: RunFn = async (_f, args) => (args[0] === 'invoke' ? { code: null, stdout: '', stderr: '', timedOut: true } : fakeClient().run(_f, args, { timeoutMs: 1 }));
    const t = await exportJlcNetlist('x', project, { run: timeout, tempRoot: dir });
    expect(t.ok ? 'ok' : t.error.code).toBe('TIMEOUT');
    const blocked: RunFn = async () => ({ code: null, stdout: '', stderr: '', timedOut: false, errno: 'EPERM' });
    const b = await exportJlcNetlist('x', project, { run: blocked, tempRoot: dir });
    expect(b.ok ? 'ok' : b.error.code).toBe('NOT_EXECUTABLE');
  });

  it('copies an .eprj3 project folder and opens the index file of the copy', async () => {
    const p3 = join(dir, 'My Project');
    await mkdir(join(p3, 'sch', 'S1'), { recursive: true });
    await mkdir(join(p3, '.git'), { recursive: true });
    await writeFile(join(p3, 'My Project.eprj3'), '{}');
    await writeFile(join(p3, 'sch', 'S1', 'P1.esch2'), '{}');
    const c = fakeClient();
    const r = await exportJlcNetlist('x', join(p3, 'My Project.eprj3'), { run: c.run, tempRoot: dir });
    expect(r.ok).toBe(true);
    const open = c.calls[1] ?? [];
    expect((open[open.indexOf('--path') + 1] ?? '').endsWith('/p/My Project.eprj3')).toBe(true);
  });

  it('runs one export at a time', async () => {
    let active = 0;
    let max = 0;
    const inner = fakeClient().run;
    const run: RunFn = async (f, a, o) => {
      if (a[0] === 'doctor') {
        active++;
        max = Math.max(max, active);
        await new Promise((res) => setTimeout(res, 20));
      }
      const r = await inner(f, a, o);
      if (a[0] === 'stop') active--;
      return r;
    };
    const rs = await Promise.all([1, 2, 3].map(() => exportJlcNetlist('x', project, { run, tempRoot: dir })));
    expect(rs.every((r) => r.ok)).toBe(true);
    expect(max).toBe(1);
  });

  it('returns one netlist per schematic, in order', async () => {
    const two = [{ schematic: 'Main', text: 'PROTEL NETLIST 2.0\r\n[\r\nDESIGNATOR\r\nR1\r\n]\r\n' }, { schematic: 'Power', text: 'PROTEL NETLIST 2.0\r\n[\r\nDESIGNATOR\r\nR1\r\n]\r\n' }];
    const r = await exportJlcNetlist('x', project, { run: fakeClient({ netlist: two }).run, tempRoot: dir });
    expect(r.ok && r.value.map((n) => n.schematic)).toEqual(['Main', 'Power']);
  });

  it('exports while the editor is open when allowed, and then never stops the client', async () => {
    const c = fakeClient({ connected: true });
    const r = await exportJlcNetlist('x', project, { run: c.run, tempRoot: dir, allowOpenEditor: true });
    expect(r.ok).toBe(true);
    expect(c.calls.map((a) => a[0])).toContain('invoke');
    expect(c.calls.some((a) => a[0] === 'stop')).toBe(false);
    expect(await leftovers()).toEqual([]);
  });

  it('keeps the script free of user data', () => {
    expect(EXPORT_SCRIPT).toContain("getNetlistFile('netlist', 'Protel2')");
    expect(EXPORT_SCRIPT).not.toMatch(/\$\{|[A-Z]:\\/);
  });
});

// Real client: runs only when JLC EDA is installed, is not running, and a project is available.
describe('real JLC EDA client', async () => {
  const found = await findJlcCli();
  const home = homedir();
  const candidates = [
    process.env.SPICE_REWIND_JLC_PROJECT ?? '',
    join(home, 'Documents', 'LCEDA-Pro', 'projects', 'guaji.eprj2'),
  ].filter((p) => p !== '' && existsSync(p));
  const available = found !== null && candidates.length > 0;

  it.skipIf(!available)('exports a real project twice with identical text that the parser reads', async () => {
    const cli = found?.path ?? '';
    const checked = await checkJlcCli(cli);
    expect(checked.ok, JSON.stringify(checked)).toBe(true);
    const first = await exportJlcNetlist(cli, candidates[0] ?? '');
    if (!first.ok && first.error.code === 'EDITOR_RUNNING') return; // the user's editor is open: nothing to test
    expect(first.ok, JSON.stringify(first).slice(0, 600)).toBe(true);
    if (!first.ok) return;
    const second = await exportJlcNetlist(cli, candidates[0] ?? '');
    expect(second.ok ? second.value : JSON.stringify(second)).toEqual(first.value);
    expect(first.value.length).toBeGreaterThan(0);
    const model = parseNetlist(first.value[0]?.text ?? '', 'project.eprj2');
    expect(model.ok).toBe(true);
    if (model.ok) {
      expect(model.value.format).toBe('protel');
      expect(model.value.components.length).toBeGreaterThan(0);
    }
  }, 300_000);
});