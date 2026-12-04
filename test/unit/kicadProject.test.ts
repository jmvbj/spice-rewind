import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { KicadError } from '../../src/node/kicadCli';
import { KicadProjectWatcher, isKicadTemporary, isLockFile } from '../../src/node/kicadProject';
import type { ExportFn, KicadProjectInfo, SinkFn } from '../../src/node/kicadProject';
import type { AddVersionResult, SnapshotMeta } from '../../src/node/snapshotStore';

const meta = (seq: number): SnapshotMeta => ({
  seq,
  timestamp: '2026-01-01T00:00:00.000Z',
  sourceName: 'esp.kicad_sch',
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
    await sleep(25);
  }
}

describe('file name helpers', () => {
  it('recognizes KiCad lock files, with and without the old ~ prefix', () => {
    expect(isLockFile('C:\\p\\esp.kicad_sch.lck')).toBe(true);
    expect(isLockFile('C:\\p\\~esp.kicad_pro.lck')).toBe(true);
    expect(isLockFile('/p/board.kicad_pcb.lck')).toBe(true);
    expect(isLockFile('/p/board.kicad_sch')).toBe(false);
    expect(isLockFile('/p/notes.lck')).toBe(false);
  });
  it('recognizes KiCad temporary material', () => {
    expect(isKicadTemporary('/p/_autosave-esp.kicad_sch')).toBe(true);
    expect(isKicadTemporary('/p/esp-backups/esp-2026.zip')).toBe(true);
    expect(isKicadTemporary('/p/fp-info-cache')).toBe(true);
    expect(isKicadTemporary('/p/esp.kicad_sch')).toBe(false);
  });
});

describe('KicadProjectWatcher', () => {
  let dir: string;
  let watcher: KicadProjectWatcher | undefined;
  let exports: string[];
  let concurrent: number;
  let maxConcurrent: number;
  let exportDelay: number;
  let exportResult: 'ok' | 'error';
  let sinkStatus: 'created' | 'duplicate';
  let created: SnapshotMeta[];
  let skipped: string[];
  let errors: KicadError[];
  let states: KicadProjectInfo['state'][];
  let running: boolean;

  const exportFn: ExportFn = async (sch) => {
    exports.push(sch);
    concurrent++;
    maxConcurrent = Math.max(maxConcurrent, concurrent);
    await sleep(exportDelay);
    concurrent--;
    return exportResult === 'ok'
      ? { ok: true, value: `(export ${exports.length})` }
      : { ok: false, error: { code: 'EXPORT_FAILED', message: 'boom', detail: 'x' } };
  };
  const sink: SinkFn = async (): Promise<AddVersionResult> =>
    sinkStatus === 'created'
      ? { status: 'created', meta: meta(exports.length), warnings: [], projectCreated: false }
      : { status: 'duplicate', meta: meta(1), warnings: [] };

  const begin = (options: { idleMs?: number; lockPollMs?: number } = {}) =>
    KicadProjectWatcher.start(
      dir,
      'esp',
      exportFn,
      sink,
      {
        onVersion: (m) => created.push(m),
        onSkipped: (s) => skipped.push(s.reason),
        onError: (e) => errors.push(e),
        onState: (i) => states.push(i.state),
      },
      { idleMs: options.idleMs ?? 60_000, lockPollMs: options.lockPollMs ?? 60_000, isKicadRunning: async () => running },
    );

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sr-kproj-'));
    await writeFile(join(dir, 'esp.kicad_pro'), '{}');
    await writeFile(join(dir, 'esp.kicad_sch'), '(kicad_sch)');
    exports = [];
    concurrent = 0;
    maxConcurrent = 0;
    exportDelay = 5;
    exportResult = 'ok';
    sinkStatus = 'created';
    created = [];
    skipped = [];
    errors = [];
    states = [];
    running = true;
    watcher = undefined;
  });
  afterEach(async () => {
    try {
      await watcher?.stop();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('exports once at startup when no lock file exists, using the root schematic', async () => {
    watcher = await begin();
    expect(exports).toEqual([join(dir, 'esp.kicad_sch')]);
    expect(created).toHaveLength(1);
    expect(watcher.info.state).toBe('closed');
    expect(states).toContain('exporting');
  });

  it('does not export at startup while the project is open, and exports when the last lock disappears', async () => {
    await writeFile(join(dir, 'esp.kicad_sch.lck'), 'user');
    await writeFile(join(dir, 'esp.kicad_pro.lck'), 'user');
    watcher = await begin();
    expect(exports).toEqual([]);
    expect(watcher.info.state).toBe('open');
    await rm(join(dir, 'esp.kicad_sch.lck'));
    await sleep(400);
    expect(exports).toEqual([]); // one lock is still there
    await rm(join(dir, 'esp.kicad_pro.lck'));
    await waitFor(() => created.length === 1);
    await waitFor(() => watcher?.info.state === 'closed');
  });

  it('treats lock files without a running KiCad as stale and exports at startup', async () => {
    running = false;
    await writeFile(join(dir, 'esp.kicad_sch.lck'), 'crashed');
    watcher = await begin();
    expect(exports).toHaveLength(1);
    expect(watcher.info.state).toBe('closed');
  });

  it('notices later that KiCad is gone although its lock files remain', async () => {
    await writeFile(join(dir, 'esp.kicad_sch.lck'), 'user');
    watcher = await begin({ lockPollMs: 100 });
    expect(exports).toEqual([]);
    running = false;
    await waitFor(() => exports.length === 1);
    await sleep(400);
    expect(exports).toHaveLength(1); // handled once, not on every poll
  });

  it('exports after the idle time once a schematic changed, even while the project is open', async () => {
    await writeFile(join(dir, 'esp.kicad_sch.lck'), 'user');
    watcher = await begin({ idleMs: 200 });
    expect(exports).toEqual([]);
    await writeFile(join(dir, 'esp.kicad_sch'), '(kicad_sch changed)');
    await sleep(80);
    expect(exports).toEqual([]);
    await waitFor(() => exports.length === 1);
  });

  it('every new change restarts the idle time', async () => {
    await writeFile(join(dir, 'esp.kicad_sch.lck'), 'user');
    watcher = await begin({ idleMs: 400 });
    for (let i = 0; i < 4; i++) {
      await writeFile(join(dir, 'esp.kicad_sch'), `(kicad_sch ${i})`);
      await sleep(150);
    }
    expect(exports).toEqual([]);
    await waitFor(() => exports.length === 1);
  });

  it('ignores autosave files and backup folders', async () => {
    await writeFile(join(dir, 'esp.kicad_sch.lck'), 'user');
    watcher = await begin({ idleMs: 150 });
    await writeFile(join(dir, '_autosave-esp.kicad_sch'), 'auto');
    await mkdir(join(dir, 'esp-backups'));
    await writeFile(join(dir, 'esp-backups', 'old.kicad_sch'), 'old');
    await sleep(600);
    expect(exports).toEqual([]);
  });

  it('manual snapshot works while the project is open and reports the outcome', async () => {
    await writeFile(join(dir, 'esp.kicad_sch.lck'), 'user');
    watcher = await begin();
    const outcome = await watcher.snapshotNow();
    expect(outcome.status).toBe('created');
    expect(exports).toHaveLength(1);
    expect(watcher.info.state).toBe('open');
  });

  it('never runs two exports at the same time', async () => {
    exportDelay = 150;
    await writeFile(join(dir, 'esp.kicad_sch.lck'), 'user');
    watcher = await begin();
    await Promise.all([watcher.snapshotNow(), watcher.snapshotNow(), watcher.snapshotNow()]);
    await waitFor(() => watcher?.info.state !== 'exporting');
    expect(maxConcurrent).toBe(1);
    expect(exports.length).toBeGreaterThanOrEqual(1);
    expect(exports.length).toBeLessThanOrEqual(2); // the requests made meanwhile share one more run
  });

  it('reports a duplicate without creating a version', async () => {
    sinkStatus = 'duplicate';
    watcher = await begin();
    expect(created).toEqual([]);
    expect(skipped).toEqual(['duplicate']);
    expect(watcher.info.state).toBe('closed');
  });

  it('reports an export error once and does not retry in a loop', async () => {
    exportResult = 'error';
    watcher = await begin();
    expect(errors).toHaveLength(1);
    expect(errors[0]?.code).toBe('EXPORT_FAILED');
    expect(watcher.info.state).toBe('error');
    expect(watcher.info.lastError?.code).toBe('EXPORT_FAILED');
    await sleep(500);
    expect(exports).toHaveLength(1);
    // A later successful export clears the error.
    exportResult = 'ok';
    expect((await watcher.snapshotNow()).status).toBe('created');
    expect(watcher.info.lastError).toBeUndefined();
  });

  it('does not loop on the lock file that kicad-cli itself creates and removes while exporting', async () => {
    // Measured with kicad-cli 10: an export writes ~<project>.kicad_pro.lck next to the project and deletes it again.
    const own: ExportFn = async (sch) => {
      exports.push(sch);
      const lock = join(dir, '~esp.kicad_pro.lck');
      await writeFile(lock, '{"hostname":"x"}');
      await sleep(150);
      await rm(lock, { force: true });
      await sleep(30);
      return { ok: true, value: `(export ${exports.length})` };
    };
    watcher = await KicadProjectWatcher.start(dir, 'esp', own, sink, { onState: (i) => states.push(i.state) }, {
      idleMs: 60_000,
      lockPollMs: 60_000,
      ownLockGraceMs: 300,
      isKicadRunning: async () => running,
    });
    expect(exports).toHaveLength(1);
    await sleep(1200);
    expect(exports).toHaveLength(1);
    expect(watcher.info.state).toBe('closed');
  });

  it('still notices a project the user opened while the app was exporting', async () => {
    const slow: ExportFn = async (sch) => {
      exports.push(sch);
      await writeFile(join(dir, 'esp.kicad_sch.lck'), 'user');
      await sleep(100);
      return { ok: true, value: `(export ${exports.length})` };
    };
    watcher = await KicadProjectWatcher.start(dir, 'esp', slow, sink, {}, { idleMs: 60_000, lockPollMs: 60_000, ownLockGraceMs: 200, isKicadRunning: async () => true });
    await waitFor(() => watcher?.info.state === 'open');
    await rm(join(dir, 'esp.kicad_sch.lck'));
    await waitFor(() => exports.length === 2);
  });

  it('stop() is idempotent and ends all activity', async () => {
    await writeFile(join(dir, 'esp.kicad_sch.lck'), 'user');
    watcher = await begin({ idleMs: 100 });
    await writeFile(join(dir, 'esp.kicad_sch'), '(kicad_sch changed)');
    await watcher.stop();
    await watcher.stop();
    await sleep(400);
    expect(exports).toEqual([]);
  });
});