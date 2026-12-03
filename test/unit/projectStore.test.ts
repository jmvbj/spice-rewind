import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { STORE_DIR_NAME, SnapshotStore } from '../../src/node/snapshotStore';

const samples = join(__dirname, '..', '..', 'samples');
const A = readFileSync(join(samples, 'versionA.net'), 'utf8');
const B = readFileSync(join(samples, 'versionB.net'), 'utf8');
// Same board design but a different main chip: must become a different project.
const OTHER = A.split('RP2354A').join('STM32F103C8');

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'sr-proj-'));
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describe('projects in the snapshot store', () => {
  it('puts revisions of one board into one project with 1-based revisions', async () => {
    const s = await SnapshotStore.open(tmp);
    const r1 = await s.addVersion(join(tmp, 'a.net'), A);
    const r2 = await s.addVersion(join(tmp, 'b.net'), B);
    expect(r1.status === 'created' && r1.projectCreated).toBe(true);
    expect(r2.status === 'created' && r2.projectCreated).toBe(false);
    const projects = s.listProjects();
    expect(projects).toHaveLength(1);
    expect(projects[0]?.name).toBe('RP2354A');
    expect(s.listVersions().map((m) => [m.seq, m.rev])).toEqual([
      [1, 1],
      [2, 2],
    ]);
  });

  it('separates a different main chip into its own project', async () => {
    const s = await SnapshotStore.open(tmp);
    await s.addVersion(join(tmp, 'a.net'), A);
    const r = await s.addVersion(join(tmp, 'x.net'), OTHER);
    expect(r.status === 'created' && r.projectCreated).toBe(true);
    const names = s.listProjects().map((p) => p.name).sort();
    expect(names).toEqual(['RP2354A', 'STM32F103C8']);
    const [p1, p2] = [s.listVersions()[0]?.projectId, s.listVersions()[1]?.projectId];
    expect(p1).not.toBe(p2);
    expect(s.listVersions().every((m) => m.rev === 1)).toBe(true);
  });

  it('dedupes against the latest version of each project, not of the whole folder', async () => {
    const s = await SnapshotStore.open(tmp);
    await s.addVersion(join(tmp, 'a.net'), A);
    await s.addVersion(join(tmp, 'x.net'), OTHER);
    // A is still the latest of its own project even though OTHER came later.
    expect((await s.addVersion(join(tmp, 'a.net'), A)).status).toBe('duplicate');
    // A change back to older content is a new version.
    await s.addVersion(join(tmp, 'a.net'), B);
    expect((await s.addVersion(join(tmp, 'a.net'), A)).status).toBe('created');
  });

  it('skips unchanged files of the initial scan when any stored version matches', async () => {
    const s = await SnapshotStore.open(tmp);
    await s.addVersion(join(tmp, 'a.net'), A);
    await s.addVersion(join(tmp, 'b.net'), B);
    expect((await s.addVersion(join(tmp, 'a.net'), A, { initialScan: true })).status).toBe('duplicate');
    expect((await s.addVersion(join(tmp, 'b.net'), B, { initialScan: true })).status).toBe('duplicate');
    expect(s.listVersions()).toHaveLength(2);
  });

  it('keeps projects after reopening', async () => {
    const a = await SnapshotStore.open(tmp);
    await a.addVersion(join(tmp, 'a.net'), A);
    await a.addVersion(join(tmp, 'x.net'), OTHER);
    const b = await SnapshotStore.open(tmp);
    expect(b.warnings).toEqual([]);
    expect(b.listProjects()).toHaveLength(2);
    expect(b.listVersions().map((m) => m.projectId)).toEqual(a.listVersions().map((m) => m.projectId));
  });

  it('migrates a store created before projects existed and keeps a backup of the old index', async () => {
    const a = await SnapshotStore.open(tmp);
    await a.addVersion(join(tmp, 'a.net'), A);
    await a.addVersion(join(tmp, 'b.net'), B);
    await a.addVersion(join(tmp, 'x.net'), OTHER);
    // Turn it into an old-format store: no project fields in the index, no projects file.
    const dir = join(tmp, STORE_DIR_NAME);
    const old = (JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) as Record<string, unknown>[]).map((m) => {
      const { projectId: _p, rev: _r, ...rest } = m;
      return rest;
    });
    writeFileSync(join(dir, 'index.json'), JSON.stringify(old), 'utf8');
    rmSync(join(dir, 'projects.json'));

    const s = await SnapshotStore.open(tmp);
    expect(s.listProjects().map((p) => p.name).sort()).toEqual(['RP2354A', 'STM32F103C8']);
    expect(s.listVersions().map((m) => m.rev)).toEqual([1, 2, 1]);
    expect(readFileSync(join(dir, 'index.legacy.json'), 'utf8')).toContain('"seq"');
    const again = await SnapshotStore.open(tmp);
    expect(again.listProjects()).toHaveLength(2);
    expect(again.warnings).toEqual([]);
  });

  it('renames a project, and an empty name restores the automatic one', async () => {
    const s = await SnapshotStore.open(tmp);
    await s.addVersion(join(tmp, 'a.net'), A);
    const id = s.listProjects()[0]!.id;
    const renamed = await s.renameProject(id, '  Watch board  ');
    expect([renamed.name, renamed.nameLocked]).toEqual(['Watch board', true]);
    expect((await SnapshotStore.open(tmp)).listProjects()[0]?.name).toBe('Watch board');
    const reset = await s.renameProject(id, '');
    expect([reset.name, reset.nameLocked]).toEqual(['RP2354A', false]);
    await expect(s.renameProject('nope', 'x')).rejects.toThrow(/Unknown project/);
  });

  it('merges one project into another and renumbers revisions', async () => {
    const s = await SnapshotStore.open(tmp);
    await s.addVersion(join(tmp, 'a.net'), A);
    await s.addVersion(join(tmp, 'x.net'), OTHER);
    const [first, second] = s.listProjects().sort((p, q) => p.latestSeq - q.latestSeq);
    const merged = await s.mergeProjects(second!.id, first!.id);
    expect(merged.versionCount).toBe(2);
    expect(s.listProjects()).toHaveLength(1);
    expect(s.listVersions().map((m) => m.rev)).toEqual([1, 2]);
    await expect(s.mergeProjects(first!.id, first!.id)).rejects.toThrow();
  });

  it('splits one version into a new project', async () => {
    const s = await SnapshotStore.open(tmp);
    await s.addVersion(join(tmp, 'a.net'), A);
    await s.addVersion(join(tmp, 'b.net'), B);
    const created = await s.splitVersion(2);
    expect(created.versionCount).toBe(1);
    expect(s.listProjects()).toHaveLength(2);
    expect(s.listVersions().map((m) => m.rev)).toEqual([1, 1]);
    expect(s.listVersions()[0]?.projectId).not.toBe(s.listVersions()[1]?.projectId);
    await expect(s.splitVersion(1)).rejects.toThrow(/only one/);
    await expect(s.splitVersion(99)).rejects.toThrow(/Unknown/);
  });

  it('getVersion reports the project and revision from the index', async () => {
    const s = await SnapshotStore.open(tmp);
    await s.addVersion(join(tmp, 'a.net'), A);
    await s.addVersion(join(tmp, 'b.net'), B);
    await s.splitVersion(2);
    const snap = await s.getVersion(2);
    expect(snap?.rev).toBe(1);
    expect(snap?.projectId).toBe(s.listVersions()[1]?.projectId);
  });
});