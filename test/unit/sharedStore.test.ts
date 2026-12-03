import { copyFile, mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createServer } from '../../src/mcp/server';
import { MAX_NOTE_CHARS, SnapshotStore } from '../../src/node/snapshotStore';
import type { SnapshotMeta } from '../../src/node/snapshotStore';
import { FolderWatcher } from '../../src/node/watcher';

const SAMPLES = join(__dirname, '..', '..', 'samples');
const read = (f: string) => readFile(join(SAMPLES, f), 'utf8');
const waitFor = async (cond: () => boolean, ms = 10000) => {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
};

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'sr-shared-'));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe('a store kept in its own directory', () => {
  it('writes index and snapshots straight into that directory and remembers the source folder', async () => {
    const dir = join(tmp, 'store');
    const s = await SnapshotStore.openAt(dir);
    await s.addVersion(join(tmp, 'projectA', 'a.net'), await read('versionA.net'));
    const names = (await readdir(dir)).sort();
    expect(names).toEqual(['0001-a.net.json', 'index.json', 'projects.json']);
    expect(s.dir).toBe(dir);
    const meta = s.listVersions()[0] as SnapshotMeta;
    expect(meta.sourceDir).toBe(join(tmp, 'projectA'));
    expect((await s.getVersion(1))?.sourceDir).toBe(join(tmp, 'projectA'));
    const again = await SnapshotStore.openAt(dir);
    expect(again.warnings).toEqual([]);
    expect(again.listVersions()[0]?.sourceDir).toBe(join(tmp, 'projectA'));
  });

  it('writes from several callers at once never lose or duplicate a version', async () => {
    const dir = join(tmp, 'store');
    const s = await SnapshotStore.openAt(dir);
    const base = await read('versionA.net');
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => s.addVersion(join(tmp, `f${i % 3}`, `n${i}.net`), `${base}\n# variant ${i}\n`)),
    );
    expect(results.every((r) => r.status === 'created')).toBe(true);
    const seqs = s.listVersions().map((m) => m.seq);
    expect(seqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(s.listVersions().map((m) => m.rev)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const reopened = await SnapshotStore.openAt(dir);
    expect(reopened.listVersions().map((m) => m.seq)).toEqual(seqs);
    expect(reopened.warnings).toEqual([]);
  });
});

describe('version notes', () => {
  it('sets, trims, limits, clears and persists a note', async () => {
    const dir = join(tmp, 'store');
    const s = await SnapshotStore.openAt(dir);
    await s.addVersion(join(tmp, 'a.net'), await read('versionA.net'));
    expect((await s.setNote(1, '  after the layout review  ')).note).toBe('after the layout review');
    expect((await s.getVersion(1))?.note).toBe('after the layout review');
    expect((await SnapshotStore.openAt(dir)).listVersions()[0]?.note).toBe('after the layout review');
    expect((await s.setNote(1, 'x'.repeat(MAX_NOTE_CHARS + 50))).note).toHaveLength(MAX_NOTE_CHARS);
    const cleared = await s.setNote(1, '   ');
    expect(cleared.note).toBeUndefined();
    expect((await SnapshotStore.openAt(dir)).listVersions()[0]?.note).toBeUndefined();
  });

  it('rejects an unknown version', async () => {
    const s = await SnapshotStore.openAt(join(tmp, 'store'));
    await expect(s.setNote(7, 'x')).rejects.toThrow(/Unknown/);
  });
});

describe('several watched folders feeding one store', () => {
  it('collects versions from both folders into one project history and skips identical content', async () => {
    const s = await SnapshotStore.openAt(join(tmp, 'store'));
    const dirA = join(tmp, 'exports-a');
    const dirB = join(tmp, 'exports-b');
    await mkdir(dirA);
    await mkdir(dirB);
    const created: SnapshotMeta[] = [];
    const skipped: string[] = [];
    const cb = { onVersion: (m: SnapshotMeta) => created.push(m), onSkipped: (x: { reason: string }) => skipped.push(x.reason) };
    const opts = { stabilityThresholdMs: 150, pollIntervalMs: 50, debounceMs: 20 };
    const wa = await FolderWatcher.startWith(dirA, s, cb, opts);
    const wb = await FolderWatcher.startWith(dirB, s, cb, opts);
    try {
      await copyFile(join(SAMPLES, 'versionA.net'), join(dirA, 'board.net'));
      await waitFor(() => created.length === 1);
      // Revision B is saved in the OTHER folder: same board, so the same project.
      await copyFile(join(SAMPLES, 'versionB.net'), join(dirB, 'board-rev-b.net'));
      await waitFor(() => created.length === 2);
      // The very same content saved again in the first folder is a duplicate.
      await copyFile(join(SAMPLES, 'versionB.net'), join(dirA, 'copy.net'));
      await waitFor(() => skipped.includes('duplicate'));
      expect(created).toHaveLength(2);
      expect(s.listProjects()).toHaveLength(1);
      expect(s.listVersions().map((m) => [m.rev, m.sourceDir])).toEqual([
        [1, dirA],
        [2, dirB],
      ]);
    } finally {
      await wa.stop();
      await wb.stop();
    }
  }, 30000);
});

describe('MCP server on the shared store directory', () => {
  it('reads a store that is given as its own directory, not as a watched folder', async () => {
    const dir = join(tmp, 'store');
    const s = await SnapshotStore.openAt(dir);
    await s.addVersion(join(tmp, 'a.net'), await read('versionA.net'));
    await s.addVersion(join(tmp, 'b.net'), await read('versionB.net'));
    const server = createServer(dir);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '0.0.0' });
    await Promise.all([server.connect(st), client.connect(ct)]);
    try {
      const res = await client.callTool({ name: 'get_diff', arguments: {} });
      const text = (res.content as { text: string }[]).map((c) => c.text).join('\n');
      expect(res.isError).not.toBe(true);
      expect(text).toContain('- R13');
    } finally {
      await client.close();
    }
  });
});