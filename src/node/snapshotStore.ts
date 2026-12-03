// Snapshot store: reads/writes <folder>/.spicerewind/ (Node-only side effects).
// Layout: index.json (ordered timeline) + NNNN-<sourceName>.json (self-contained snapshot).
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { generateSpice, parseNetlist } from '../core/index';
import type { EngineError, NetlistModel, Warning } from '../core/index';

export const STORE_DIR_NAME = '.spicerewind';
const INDEX_FILE = 'index.json';
const VERSION_FILE_RE = /^(\d{4,})-.*\.json$/;

export interface SnapshotMeta {
  seq: number;
  timestamp: string;
  sourceName: string;
  hash: string;
  componentCount: number;
  netCount: number;
}

export interface Snapshot extends SnapshotMeta {
  spice: string;
  model: NetlistModel;
}

export type AddVersionResult =
  | { status: 'created'; meta: SnapshotMeta; warnings: Warning[] }
  | { status: 'duplicate'; meta: SnapshotMeta; warnings: Warning[] }
  | { status: 'parse-error'; error: EngineError; warnings: Warning[] };

/** Thrown when the store cannot be written; message includes the directory and the system error. */
export class SnapshotWriteError extends Error {
  readonly dir: string;
  constructor(dir: string, cause: unknown) {
    const sys = cause instanceof Error ? cause.message : String(cause);
    super(`Cannot write snapshot store at ${dir}: ${sys}`);
    this.name = 'SnapshotWriteError';
    this.dir = dir;
    this.cause = cause;
  }
}

export function hashText(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isMeta(v: unknown): v is SnapshotMeta {
  return (
    isRecord(v) &&
    typeof v.seq === 'number' &&
    Number.isInteger(v.seq) &&
    v.seq > 0 &&
    typeof v.timestamp === 'string' &&
    typeof v.sourceName === 'string' &&
    typeof v.hash === 'string' &&
    typeof v.componentCount === 'number' &&
    typeof v.netCount === 'number'
  );
}

function isSnapshot(v: unknown): v is Snapshot {
  if (!isMeta(v)) return false;
  const rec = v as unknown as Record<string, unknown>;
  return typeof rec.spice === 'string' && isRecord(rec.model);
}

function toMeta(s: SnapshotMeta): SnapshotMeta {
  return {
    seq: s.seq,
    timestamp: s.timestamp,
    sourceName: s.sourceName,
    hash: s.hash,
    componentCount: s.componentCount,
    netCount: s.netCount,
  };
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function safeFileName(name: string): string {
  return name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
}

function versionFileName(seq: number, sourceName: string): string {
  return `${String(seq).padStart(4, '0')}-${safeFileName(sourceName)}.json`;
}

/** Writes to a temp file then renames into place so an interrupted write never leaves a partial file. */
async function atomicWrite(target: string, data: string): Promise<void> {
  const tmp = `${target}.tmp`;
  try {
    await writeFile(tmp, data, 'utf8');
    await rename(tmp, target);
  } catch (e) {
    try {
      await rm(tmp, { force: true });
    } catch (cleanupErr) {
      console.error(`snapshotStore: failed to remove temp file ${tmp}: ${errMsg(cleanupErr)}`);
    }
    throw e;
  }
}

export class SnapshotStore {
  /** Warnings collected while opening/reading (corrupt index, skipped files). */
  readonly warnings: Warning[] = [];
  private index: SnapshotMeta[] = [];
  private fileNames = new Map<number, string>();

  private constructor(readonly folder: string) {}

  get dir(): string {
    return join(this.folder, STORE_DIR_NAME);
  }

  /** Opens (does not create) the store for a watched folder. Never throws for corrupt data. */
  static async open(folder: string): Promise<SnapshotStore> {
    const store = new SnapshotStore(folder);
    await store.load();
    return store;
  }

  private warn(code: string, message: string): void {
    console.warn(`snapshotStore: ${message}`);
    this.warnings.push({ code, message });
  }

  private async load(): Promise<void> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') return; // no store yet
      this.warn('STORE_UNREADABLE', `Cannot read snapshot directory ${this.dir}: ${errMsg(e)}`);
      return;
    }
    const versionFiles = names.filter((n) => VERSION_FILE_RE.test(n)).sort();
    for (const n of versionFiles) {
      const m = VERSION_FILE_RE.exec(n);
      if (m) this.fileNames.set(Number(m[1]), n);
    }

    let indexOk = false;
    try {
      const raw = await readFile(join(this.dir, INDEX_FILE), 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.every(isMeta)) {
        this.index = (parsed as SnapshotMeta[]).map(toMeta).sort((a, b) => a.seq - b.seq);
        indexOk = true;
      } else {
        this.warn('INDEX_CORRUPT', `Snapshot index ${join(this.dir, INDEX_FILE)} has an invalid structure; rebuilding from version files`);
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        this.warn('INDEX_CORRUPT', `Snapshot index ${join(this.dir, INDEX_FILE)} is unreadable (${errMsg(e)}); rebuilding from version files`);
      } else if (versionFiles.length > 0) {
        this.warn('INDEX_MISSING', `Snapshot index missing in ${this.dir}; rebuilding from version files`);
      } else {
        return;
      }
    }
    if (!indexOk) await this.rebuildIndex(versionFiles);
  }

  private async rebuildIndex(versionFiles: string[]): Promise<void> {
    const metas: SnapshotMeta[] = [];
    for (const n of versionFiles) {
      const snap = await this.readSnapshotFile(n);
      if (snap) metas.push(toMeta(snap));
    }
    metas.sort((a, b) => a.seq - b.seq);
    this.index = metas;
    try {
      await atomicWrite(join(this.dir, INDEX_FILE), JSON.stringify(this.index, null, 2));
    } catch (e) {
      this.warn('INDEX_REWRITE_FAILED', `Could not rewrite snapshot index in ${this.dir}: ${errMsg(e)}`);
    }
  }

  private async readSnapshotFile(fileName: string): Promise<Snapshot | undefined> {
    try {
      const raw = await readFile(join(this.dir, fileName), 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (!isSnapshot(parsed)) {
        this.warn('SNAPSHOT_INVALID', `Skipping snapshot file ${fileName}: missing or malformed fields`);
        return undefined;
      }
      return parsed;
    } catch (e) {
      this.warn('SNAPSHOT_INVALID', `Skipping snapshot file ${fileName}: ${errMsg(e)}`);
      return undefined;
    }
  }

  /** Timeline ordered by sequence number. */
  listVersions(): SnapshotMeta[] {
    return this.index.map(toMeta);
  }

  /** Loads one full snapshot; undefined when unknown or its file is invalid (a warning is recorded). */
  async getVersion(seq: number): Promise<Snapshot | undefined> {
    if (!this.index.some((m) => m.seq === seq)) return undefined;
    const fileName = this.fileNames.get(seq);
    if (!fileName) {
      this.warn('SNAPSHOT_INVALID', `Snapshot file for sequence ${seq} not found in ${this.dir}`);
      return undefined;
    }
    return this.readSnapshotFile(fileName);
  }

  latestMeta(): SnapshotMeta | undefined {
    const last = this.index[this.index.length - 1];
    return last ? toMeta(last) : undefined;
  }

  async latest(): Promise<Snapshot | undefined> {
    const meta = this.latestMeta();
    return meta ? this.getVersion(meta.seq) : undefined;
  }

  /**
   * Parses `text`, and writes a new snapshot unless it is hash-equal to the latest snapshot of the same
   * source file or fails to parse (existing snapshots stay untouched). Throws SnapshotWriteError on I/O failure.
   */
  async addVersion(sourcePath: string, text: string): Promise<AddVersionResult> {
    const sourceName = basename(sourcePath);
    const hash = hashText(text);

    // Folder-level history: compare against the latest version overall, whatever its filename.
    const prev = this.index[this.index.length - 1];
    if (prev && prev.hash === hash) {
      return { status: 'duplicate', meta: toMeta(prev), warnings: [] };
    }

    const parsed = parseNetlist(text, sourceName);
    if (!parsed.ok) {
      return { status: 'parse-error', error: parsed.error, warnings: parsed.warnings };
    }
    const model = parsed.value;
    const spice = generateSpice(model);

    const maxSeq = Math.max(0, ...this.index.map((m) => m.seq), ...this.fileNames.keys());
    const meta: SnapshotMeta = {
      seq: maxSeq + 1,
      timestamp: new Date().toISOString(),
      sourceName,
      hash,
      componentCount: model.components.length,
      netCount: model.nets.length,
    };
    const fileName = versionFileName(meta.seq, sourceName);
    const snapshot: Snapshot = { ...meta, spice, model };
    const newIndex = [...this.index, meta];

    try {
      await mkdir(this.dir, { recursive: true });
      await atomicWrite(join(this.dir, fileName), JSON.stringify(snapshot, null, 2));
      await atomicWrite(join(this.dir, INDEX_FILE), JSON.stringify(newIndex, null, 2));
    } catch (e) {
      console.error(`snapshotStore: write failed in ${this.dir}: ${errMsg(e)}`);
      throw new SnapshotWriteError(this.dir, e);
    }
    this.index = newIndex;
    this.fileNames.set(meta.seq, fileName);
    return { status: 'created', meta: toMeta(meta), warnings: parsed.warnings };
  }
}

/** Convenience wrapper matching the design's `open(folder)` entry point. */
export function openSnapshotStore(folder: string): Promise<SnapshotStore> {
  return SnapshotStore.open(folder);
}
