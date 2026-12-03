import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SnapshotStore, STORE_DIR_NAME } from '../../src/node/snapshotStore';

const FIXTURE = join(__dirname, '..', 'fixtures', 'sample.kicad.net');

describe('SnapshotStore', () => {
  let tmp: string;
  let text: string;

  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), 'spicerewind-snap-'));
    text = await readFile(FIXTURE, 'utf8');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(tmp, { recursive: true, force: true });
  });

  const src = () => join(tmp, 'demo.net');

  it('opens an empty folder without creating the store', async () => {
    const store = await SnapshotStore.open(tmp);
    expect(store.listVersions()).toEqual([]);
    expect(await store.latest()).toBeUndefined();
    expect(await readdir(tmp)).toEqual([]);
  });

  it('creates the first version with meta, spice and model', async () => {
    const store = await SnapshotStore.open(tmp);
    const r = await store.addVersion(src(), text);
    expect(r.status).toBe('created');
    const names = await readdir(join(tmp, STORE_DIR_NAME));
    expect(names.sort()).toEqual(['0001-demo.net.json', 'index.json', 'projects.json']);
    const snap = await store.getVersion(1);
    expect(snap?.sourceName).toBe('demo.net');
    expect(snap?.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(snap?.spice.length).toBeGreaterThan(0);
    expect(snap?.model.components.length).toBe(snap?.componentCount);
    expect(store.listVersions()).toHaveLength(1);
  });

  it('skips a new version when the hash equals the latest', async () => {
    const store = await SnapshotStore.open(tmp);
    await store.addVersion(src(), text);
    const r = await store.addVersion(src(), text);
    expect(r.status).toBe('duplicate');
    expect(store.listVersions()).toHaveLength(1);
  });

  it('dedupes against the latest version in the folder across filenames', async () => {
    const store = await SnapshotStore.open(tmp);
    await store.addVersion(join(tmp, 'a.net'), text);
    const same = await store.addVersion(join(tmp, 'b.net'), text);
    expect(same.status).toBe('duplicate');
    expect(store.listVersions()).toHaveLength(1);
    const diff = await store.addVersion(join(tmp, 'b.net'), text + '\n');
    expect(diff.status).toBe('created');
    expect(store.listVersions().map((m) => m.sourceName)).toEqual(['a.net', 'b.net']);
  });

  it('creates a second version when content changes', async () => {
    const store = await SnapshotStore.open(tmp);
    await store.addVersion(src(), text);
    const r = await store.addVersion(src(), text + '\n');
    expect(r.status).toBe('created');
    expect(store.listVersions().map((m) => m.seq)).toEqual([1, 2]);
    expect((await store.latest())?.seq).toBe(2);
  });

  it('persists across reopen', async () => {
    const a = await SnapshotStore.open(tmp);
    await a.addVersion(src(), text);
    await a.addVersion(src(), text + '\n');
    const b = await SnapshotStore.open(tmp);
    expect(b.listVersions().map((m) => m.seq)).toEqual([1, 2]);
    expect(b.warnings).toEqual([]);
    expect((await b.getVersion(1))?.spice).toBeTruthy();
    expect((await b.addVersion(src(), text + '\n')).status).toBe('duplicate');
    expect((await b.addVersion(src(), text + '\n\n')).status).toBe('created');
    expect(b.listVersions().map((m) => m.seq)).toEqual([1, 2, 3]);
  });

  it('recovers from a corrupt index by rebuilding it and warns', async () => {
    const a = await SnapshotStore.open(tmp);
    await a.addVersion(src(), text);
    await a.addVersion(src(), text + '\n');
    await writeFile(join(tmp, STORE_DIR_NAME, 'index.json'), '{not json', 'utf8');
    const b = await SnapshotStore.open(tmp);
    expect(b.listVersions().map((m) => m.seq)).toEqual([1, 2]);
    expect(b.warnings.some((w) => w.code === 'INDEX_CORRUPT')).toBe(true);
    const c = await SnapshotStore.open(tmp);
    expect(c.warnings).toEqual([]);
  });

  it('skips an invalid version file with a named warning', async () => {
    const a = await SnapshotStore.open(tmp);
    await a.addVersion(src(), text);
    await a.addVersion(src(), text + '\n');
    await writeFile(join(tmp, STORE_DIR_NAME, '0001-demo.net.json'), 'garbage', 'utf8');
    const b = await SnapshotStore.open(tmp);
    expect(await b.getVersion(1)).toBeUndefined();
    expect(b.warnings.some((w) => w.message.includes('0001-demo.net.json'))).toBe(true);
    expect((await b.getVersion(2))?.seq).toBe(2);
  });

  it('keeps existing snapshots and reports an error for an unparseable netlist', async () => {
    const store = await SnapshotStore.open(tmp);
    await store.addVersion(src(), text);
    const r = await store.addVersion(src(), 'this is not a netlist');
    expect(r.status).toBe('parse-error');
    if (r.status === 'parse-error') expect(r.error.message.length).toBeGreaterThan(0);
    expect(store.listVersions()).toHaveLength(1);
    const empty = await store.addVersion(src(), '');
    expect(empty.status).toBe('parse-error');
    expect((await readdir(join(tmp, STORE_DIR_NAME))).sort()).toEqual(['0001-demo.net.json', 'index.json', 'projects.json']);
  });

  it('throws a write error naming the directory and system message', async () => {
    // A file where the store directory should be makes mkdir fail.
    await writeFile(join(tmp, STORE_DIR_NAME), 'x', 'utf8');
    const store = await SnapshotStore.open(tmp);
    await expect(store.addVersion(src(), text)).rejects.toThrow(STORE_DIR_NAME);
  });
});
