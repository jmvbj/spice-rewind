import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copyFile, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FolderWatcher, readWithRetry } from '../../src/node/watcher';
import type { SnapshotMeta } from '../../src/node/snapshotStore';

const SAMPLE_A = join(__dirname, '..', '..', 'samples', 'versionA.net');
const SAMPLE_B = join(__dirname, '..', '..', 'samples', 'versionB.net');

async function waitFor(cond: () => boolean, timeoutMs = 8000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('FolderWatcher', () => {
  let dir: string;
  let watcher: FolderWatcher | undefined;
  const versions: SnapshotMeta[] = [];
  const skipped: string[] = [];
  const errors: Error[] = [];

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'spicerewind-wat-'));
    versions.length = 0;
    skipped.length = 0;
    errors.length = 0;
    watcher = await FolderWatcher.start(
      dir,
      {
        onVersion: (m) => versions.push(m),
        onSkipped: (s) => skipped.push(s.reason),
        onError: (e) => errors.push(e),
      },
      { stabilityThresholdMs: 150, pollIntervalMs: 50, debounceMs: 20 },
    );
  });

  afterEach(async () => {
    try {
      await watcher?.stop();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('creates a version, skips identical rewrite, then creates a second version', async () => {
    const target = join(dir, 'board.net');
    await copyFile(SAMPLE_A, target);
    await waitFor(() => versions.length === 1);

    const textA = await readFile(SAMPLE_A, 'utf8');
    await writeFile(target, textA, 'utf8');
    await waitFor(() => skipped.includes('duplicate'));
    expect(versions).toHaveLength(1);

    await copyFile(SAMPLE_B, target);
    await waitFor(() => versions.length === 2);
    expect(versions[1]!.seq).toBe(2);
    expect(errors).toEqual([]);
  }, 20000);

  it('ignores files inside .spicerewind', async () => {
    await mkdir(join(dir, '.spicerewind'), { recursive: true });
    await copyFile(SAMPLE_A, join(dir, '.spicerewind', 'inner.net'));
    await sleep(1000);
    expect(versions).toHaveLength(0);
    expect(skipped).toHaveLength(0);
  }, 20000);

  it('stop() releases the watcher: no further events, idempotent', async () => {
    await watcher!.stop();
    await watcher!.stop();
    await copyFile(SAMPLE_A, join(dir, 'late.net'));
    await sleep(1000);
    expect(versions).toHaveLength(0);
  }, 20000);
});

describe('FolderWatcher restart', () => {
  it('does not create duplicate versions when a folder with several netlists is watched again', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'spicerewind-restart-'));
    const created: SnapshotMeta[] = [];
    const skippedReasons: string[] = [];
    const callbacks = { onVersion: (m: SnapshotMeta) => created.push(m), onSkipped: (s: { reason: string }) => skippedReasons.push(s.reason) };
    const opts = { stabilityThresholdMs: 150, pollIntervalMs: 50, debounceMs: 20 };
    try {
      await copyFile(SAMPLE_A, join(dir, 'a.net'));
      await copyFile(SAMPLE_B, join(dir, 'b.net'));
      const first = await FolderWatcher.start(dir, callbacks, opts);
      await waitFor(() => created.length === 2);
      await first.stop();

      // The files are unchanged. A second watcher must recognize both as already stored.
      await sleep(100);
      created.length = 0;
      skippedReasons.length = 0;
      const second = await FolderWatcher.start(dir, callbacks, opts);
      await waitFor(() => skippedReasons.length === 2);
      await second.stop();
      expect(created).toEqual([]);
      expect(skippedReasons).toEqual(['duplicate', 'duplicate']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30000);
});
describe('FolderWatcher initial scan order', () => {
  it('creates versions of existing files oldest first by modification time, not by file name', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'spicerewind-order-'));
    const SAMPLE_C = join(__dirname, '..', '..', 'samples', 'versionC.net');
    const created: SnapshotMeta[] = [];
    try {
      // File names sort a < b < c, modification times run the other way round: c oldest, a newest.
      await copyFile(SAMPLE_A, join(dir, 'a.net'));
      await copyFile(SAMPLE_B, join(dir, 'b.net'));
      await copyFile(SAMPLE_C, join(dir, 'c.net'));
      const day = 24 * 3600 * 1000;
      await utimes(join(dir, 'a.net'), new Date(Date.now() - 1 * day), new Date(Date.now() - 1 * day));
      await utimes(join(dir, 'b.net'), new Date(Date.now() - 2 * day), new Date(Date.now() - 2 * day));
      await utimes(join(dir, 'c.net'), new Date(Date.now() - 3 * day), new Date(Date.now() - 3 * day));
      const w = await FolderWatcher.start(
        dir,
        { onVersion: (m) => created.push(m) },
        { stabilityThresholdMs: 150, pollIntervalMs: 50, debounceMs: 20 },
      );
      await waitFor(() => created.length === 3);
      await w.stop();
      expect(created.map((m) => m.sourceName)).toEqual(['c.net', 'b.net', 'a.net']);
      expect(created.map((m) => m.seq)).toEqual([1, 2, 3]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30000);
});
describe('readWithRetry', () => {
  it('rejects for a missing file without retrying on ENOENT', async () => {
    const start = Date.now();
    await expect(readWithRetry(join(tmpdir(), 'spicerewind-does-not-exist.net'))).rejects.toThrow();
    expect(Date.now() - start).toBeLessThan(500);
  });
});
