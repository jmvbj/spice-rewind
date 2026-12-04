import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SnapshotStore } from '../../src/node/snapshotStore';

const SAMPLES = join(__dirname, '..', '..', 'samples');
const read = (f: string) => readFile(join(SAMPLES, f), 'utf8');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'sr-prune-'));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

/** A store with three versions of one project (A, B, C) saved a few milliseconds apart. */
async function threeVersions(): Promise<{ s: SnapshotStore; times: number[] }> {
  const s = await SnapshotStore.openAt(join(tmp, 'store'));
  const times: number[] = [];
  for (const f of ['versionA.net', 'versionB.net', 'versionC.net']) {
    const r = await s.addVersion(join(tmp, 'w', f), await read(f));
    if (r.status !== 'created') throw new Error(`expected a new version for ${f}`);
    times.push(Date.parse(r.meta.timestamp));
    await sleep(15);
  }
  return { s, times };
}

describe('cleaning up old versions', () => {
  it('deletes versions before the cutoff and their files, and keeps the newest version of the project', async () => {
    const { s } = await threeVersions();
    expect(s.listProjects()).toHaveLength(1);
    const r = await s.pruneBefore(Date.now() + 60_000);
    expect(r).toEqual({ removed: 2, failedFiles: 0 });
    expect(s.listVersions().map((m) => m.sourceName)).toEqual(['versionC.net']);
    expect(s.listProjects()).toHaveLength(1);
    const files = (await readdir(join(tmp, 'store'))).filter((n) => /^\d{4}-/.test(n));
    expect(files).toEqual(['0003-versionC.net.json']);
  });

  it('keeps versions saved on or after the cutoff, and previews the same count it deletes', async () => {
    const { s, times } = await threeVersions();
    const cutoff = times[1] as number;
    expect(s.prunableBefore(cutoff).map((m) => m.seq)).toEqual([1]);
    expect((await s.pruneBefore(cutoff)).removed).toBe(1);
    expect(s.listVersions().map((m) => m.seq)).toEqual([2, 3]);
  });

  it('survives a reopen, keeps the revision numbers, and numbers the next version after the highest one', async () => {
    const { s } = await threeVersions();
    await s.pruneBefore(Date.now() + 60_000);
    const again = await SnapshotStore.openAt(join(tmp, 'store'));
    expect(again.listVersions().map((m) => [m.seq, m.rev])).toEqual([[3, 3]]);
    const next = await again.addVersion(join(tmp, 'w', 'versionA.net'), await read('versionA.net'));
    expect(next.status === 'created' && [next.meta.seq, next.meta.rev]).toEqual([4, 4]);
  });

  it('does nothing when no version is old enough', async () => {
    const { s } = await threeVersions();
    expect(await s.pruneBefore(0)).toEqual({ removed: 0, failedFiles: 0 });
    expect(s.listVersions()).toHaveLength(3);
  });
});