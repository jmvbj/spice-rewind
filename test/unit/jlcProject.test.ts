import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { JlcError } from '../../src/node/jlcCli';
import { JlcProjectWatcher, findJlcProjects, schematicSourcePath } from '../../src/node/jlcProject';
import type { ExportFn, JlcProjectInfo, SinkFn } from '../../src/node/jlcProject';
import type { AddVersionResult, SnapshotMeta } from '../../src/node/snapshotStore';

const meta = (seq: number): SnapshotMeta => ({
  seq,
  timestamp: '2026-01-01T00:00:00.000Z',
  sourceName: 'guaji.eprj2',
  hash: `h${seq}`,
  componentCount: 1,
  netCount: 1,
  projectId: 'p1',
  rev: seq,
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond: () => boolean, ms = 8000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error('waitFor timed out');
    await sleep(20);
  }
}

describe('schematicSourcePath', () => {
  it('keeps the project file for one schematic and adds a safe schematic name for several', () => {
    const f = join('C:', 'p', 'board.eprj2');
    expect(schematicSourcePath(f, 'Main', 1)).toBe(f);
    expect(schematicSourcePath(f, 'Main', 2)).toBe(join('C:', 'p', 'board.eprj2 - Main'));
    expect(schematicSourcePath(f, 'a/b:c*?', 3)).toBe(join('C:', 'p', 'board.eprj2 - a_b_c__'));
    expect(schematicSourcePath(f, '   ', 2)).toBe(join('C:', 'p', 'board.eprj2 - schematic'));
  });
});

describe('findJlcProjects', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'jlc-find-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('finds .eprj and .eprj2 files, and .eprj3 files directly or one folder down', async () => {
    await writeFile(join(dir, 'a.eprj'), '');
    await writeFile(join(dir, 'b.EPRJ2'), '');
    await writeFile(join(dir, 'c.net'), '');
    await writeFile(join(dir, 'x.eprj3'), '');
    await mkdir(join(dir, 'Proj3'));
    await writeFile(join(dir, 'Proj3', 'Proj3.eprj3'), '');
    await writeFile(join(dir, 'Proj3', 'old.eprj2'), '');
    await mkdir(join(dir, '.hidden'));
    await writeFile(join(dir, '.hidden', 'h.eprj3'), '');
    await mkdir(join(dir, 'a', 'b'), { recursive: true });
    await writeFile(join(dir, 'a', 'b', 'deep.eprj3'), '');
    const names = (await findJlcProjects(dir)).map((p) => p.file.slice(dir.length + 1).replace(/\\/g, '/'));
    expect(names.sort()).toEqual(['Proj3/Proj3.eprj3', 'a.eprj', 'b.EPRJ2', 'x.eprj3']);
  });

  it('returns an empty list for a folder that does not exist', async () => {
    expect(await findJlcProjects(join(dir, 'missing'))).toEqual([]);
  });

  it('uses the file name without extension as the project name', async () => {
    await writeFile(join(dir, '示例 工程.eprj2'), '');
    expect((await findJlcProjects(dir)).map((p) => p.name)).toEqual(['示例 工程']);
  });
});

describe('JlcProjectWatcher', () => {
  let dir: string;
  let file: string;
  let watcher: JlcProjectWatcher | undefined;
  let exports: string[];
  let concurrent: number;
  let maxConcurrent: number;
  let exportResult: 'ok' | 'error' | 'running';
  let sinkStatus: 'created' | 'duplicate';
  let created: SnapshotMeta[];
  let skipped: string[];
  let errors: JlcError[];
  let states: JlcProjectInfo['state'][];
  let running: boolean;
  let sinkPaths: string[];

  let schematics: string[];
  let requests: (boolean | undefined)[];
  const exportFn: ExportFn = async (f, req) => {
    exports.push(f);
    requests.push(req?.allowOpenEditor);
    concurrent++;
    maxConcurrent = Math.max(maxConcurrent, concurrent);
    await sleep(30);
    concurrent--;
    if (exportResult === 'running') return { ok: false, error: { code: 'EDITOR_RUNNING', message: 'running' } };
    return exportResult === 'ok' ? { ok: true, value: schematics.map((s) => ({ schematic: s, text: `PROTEL NETLIST 2.0 ${exports.length} ${s}` })) } : { ok: false, error: { code: 'EXPORT_FAILED', message: 'boom', detail: 'x' } };
  };
  const sink: SinkFn = async (p): Promise<AddVersionResult> => {
    sinkPaths.push(p);
    const m = meta(created.length + 1);
    return sinkStatus === 'created' ? { status: 'created', meta: m, warnings: [], projectCreated: false } : { status: 'duplicate', meta: m, warnings: [] };
  };
  const start = (extra: { pollMs?: number; settleMs?: number } = {}): Promise<JlcProjectWatcher> =>
    JlcProjectWatcher.start(
      file,
      exportFn,
      sink,
      {
        onVersion: (m) => created.push(m),
        onSkipped: (i) => skipped.push(i.reason),
        onError: (e) => errors.push(e),
        onState: (i) => states.push(i.state),
      },
      { pollMs: 40, settleMs: 60, isEditorRunning: async () => running, ...extra },
    );

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'jlc-watch-'));
    file = join(dir, 'guaji.eprj2');
    await writeFile(file, 'v1');
    exports = [];
    concurrent = 0;
    maxConcurrent = 0;
    exportResult = 'ok';
    sinkStatus = 'created';
    created = [];
    skipped = [];
    errors = [];
    states = [];
    running = false;
    schematics = ['Schematic1'];
    requests = [];
    sinkPaths = [];
    watcher = undefined;
  });
  afterEach(async () => {
    await watcher?.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it('exports once at start when the editor is closed', async () => {
    watcher = await start();
    await waitFor(() => created.length === 1);
    expect(exports).toEqual([file]);
    expect(watcher.info.state).toBe('closed');
    await sleep(200);
    expect(exports).toHaveLength(1);
  });

  it('waits while the editor is open, then exports once after it closes', async () => {
    running = true;
    watcher = await start();
    await sleep(250);
    expect(exports).toEqual([]);
    expect(watcher.info.state).toBe('open');
    running = false;
    await waitFor(() => exports.length === 1);
    await waitFor(() => watcher?.info.state === 'closed');
    await sleep(200);
    expect(exports).toHaveLength(1);
  });

  it('exports again after the project file changes', async () => {
    watcher = await start();
    await waitFor(() => created.length === 1);
    await writeFile(file, 'v2 changed');
    await waitFor(() => created.length === 2);
  });

  it('remembers a change made while the editor is open and exports it after closing', async () => {
    watcher = await start();
    await waitFor(() => created.length === 1);
    running = true;
    await writeFile(file, 'v2 changed');
    await sleep(250);
    expect(exports).toHaveLength(1);
    running = false;
    await waitFor(() => exports.length === 2);
  });

  it('never runs two exports at the same time', async () => {
    watcher = await start();
    await waitFor(() => created.length === 1);
    for (let i = 0; i < 4; i++) {
      await writeFile(file, `v${i + 10}`);
      void watcher.snapshotNow();
      await sleep(15);
    }
    await sleep(400);
    expect(maxConcurrent).toBe(1);
  });

  it('reports a failed export once and does not retry in a loop', async () => {
    exportResult = 'error';
    watcher = await start();
    await waitFor(() => errors.length === 1);
    await waitFor(() => watcher?.info.state === 'error');
    expect(errors.map((e) => e.code)).toEqual(['EXPORT_FAILED']);
    expect(watcher.info.state).toBe('error');
    expect(watcher.info.lastError?.code).toBe('EXPORT_FAILED');
    await sleep(300);
    expect(exports).toHaveLength(1);
    // a new change tries again, and a success clears the error
    exportResult = 'ok';
    await writeFile(file, 'v2 changed');
    await waitFor(() => exports.length === 2);
    await waitFor(() => watcher?.info.state === 'closed');
    expect(watcher.info.lastError).toBeUndefined();
  });

  it('keeps a "the editor is running" answer pending without reporting it as an error', async () => {
    exportResult = 'running';
    watcher = await start();
    await waitFor(() => exports.length >= 1);
    await waitFor(() => watcher?.info.state === 'open');
    expect(errors).toEqual([]);
    exportResult = 'ok';
    await waitFor(() => created.length === 1);
  });

  it('gives the manual button an EDITOR_RUNNING error and then exports when it can', async () => {
    watcher = await start();
    await waitFor(() => created.length === 1);
    exportResult = 'running';
    const r = await watcher.snapshotNow();
    expect(r.status).toBe('error');
    expect(r.error?.code).toBe('EDITOR_RUNNING');
    expect(errors.map((e) => e.code)).toContain('EDITOR_RUNNING');
  });

  it('counts an unchanged design as skipped', async () => {
    sinkStatus = 'duplicate';
    watcher = await start();
    await waitFor(() => skipped.length === 1);
    expect(created).toEqual([]);
    expect(skipped).toEqual(['duplicate']);
  });

  it('treats a failing process check as "editor running"', async () => {
    watcher = await JlcProjectWatcher.start(file, exportFn, sink, {}, {
      pollMs: 40,
      settleMs: 10,
      isEditorRunning: async () => {
        throw new Error('tasklist blocked');
      },
    });
    await sleep(200);
    expect(exports).toEqual([]);
    expect(watcher.info.state).toBe('open');
  });

  it('stops cleanly and is safe to stop twice', async () => {
    watcher = await start();
    await waitFor(() => created.length === 1);
    await watcher.stop();
    await watcher.stop();
    await writeFile(file, 'after stop');
    await sleep(200);
    expect(exports).toHaveLength(1);
    watcher = undefined;
  });

  it('stores one version per schematic under its own source name', async () => {
    schematics = ['Main', 'Power'];
    watcher = await start();
    await waitFor(() => created.length === 2);
    expect(sinkPaths).toEqual([join(dir, 'guaji.eprj2 - Main'), join(dir, 'guaji.eprj2 - Power')]);
  });

  it('uses the project file itself as the source name when there is one schematic', async () => {
    watcher = await start();
    await waitFor(() => created.length === 1);
    expect(sinkPaths).toEqual([file]);
  });

  it('the daily backup asks to export even while the editor is open', async () => {
    running = true;
    watcher = await start();
    await sleep(150);
    expect(exports).toEqual([]);
    const r = await watcher.scheduledSnapshot();
    expect(r.status).toBe('created');
    expect(requests).toEqual([true]);
  });

  it('follows an .eprj3 folder project by its files', async () => {
    const p3 = join(dir, 'Proj3');
    await mkdir(join(p3, 'sch'), { recursive: true });
    file = join(p3, 'Proj3.eprj3');
    await writeFile(file, '{}');
    watcher = await start();
    await waitFor(() => created.length === 1);
    await writeFile(join(p3, 'sch', 'P1.esch2'), '{"type":"DOCHEAD"}');
    await waitFor(() => exports.length === 2);
  });
});