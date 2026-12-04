// Snapshot store: reads/writes <folder>/.spicerewind/ (Node-only side effects).
// Layout: index.json (ordered timeline), projects.json (project records) and NNNN-<sourceName>.json
// (self-contained snapshot). Every snapshot belongs to one project; history and diffs never cross projects.
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { generateSpice, identifyProject, matchProjects, parseNetlist, sourceStem } from '../core/index';
import type { EngineError, NetlistModel, ProjectIdentity, Warning } from '../core/index';

export const STORE_DIR_NAME = '.spicerewind';
const INDEX_FILE = 'index.json';
const LEGACY_INDEX_FILE = 'index.legacy.json';
const PROJECTS_FILE = 'projects.json';
const VERSION_FILE_RE = /^(\d{4,})-.*\.json$/;

export interface SnapshotMeta {
  seq: number;
  timestamp: string;
  sourceName: string;
  hash: string;
  componentCount: number;
  netCount: number;
  /** Project this snapshot belongs to. */
  projectId: string;
  /** 1-based revision number inside the project. */
  rev: number;
  /** Folder the netlist file was saved in (several folders can feed one store). */
  sourceDir?: string;
  /** Free-text remark added by the user. */
  note?: string;
}

export const MAX_NOTE_CHARS = 200;

export interface Snapshot extends SnapshotMeta {
  spice: string;
  model: NetlistModel;
}

export interface ProjectRecord {
  id: string;
  name: string;
  /** True once the user renamed the project; the name is then never derived automatically. */
  nameLocked: boolean;
  /** Identity of the project's latest version; used to place new netlists. */
  identity: ProjectIdentity;
  createdAt: string;
}

export interface ProjectInfo extends ProjectRecord {
  versionCount: number;
  latestSeq: number;
  latestTimestamp: string;
}

export interface AddVersionOptions {
  /**
   * True for files that already existed (unchanged) when watching started. They are skipped when their
   * content matches ANY stored version, so restarting the watcher does not create duplicates.
   */
  initialScan?: boolean;
}

export type AddVersionResult =
  | { status: 'created'; meta: SnapshotMeta; warnings: Warning[]; projectCreated: boolean }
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

/** Fields every snapshot has; project fields are optional because older stores lack them. */
function isBaseMeta(v: unknown): v is Omit<SnapshotMeta, 'projectId' | 'rev'> & { projectId?: unknown; rev?: unknown } {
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
  if (!isBaseMeta(v)) return false;
  const rec = v as unknown as Record<string, unknown>;
  return typeof rec.spice === 'string' && isRecord(rec.model);
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'string');
}

function isIdentity(v: unknown): v is ProjectIdentity {
  return (
    isRecord(v) &&
    typeof v.primaryKey === 'string' &&
    typeof v.primaryName === 'string' &&
    typeof v.primaryIsChip === 'boolean' &&
    isStringArray(v.secondaryKeys) &&
    isStringArray(v.signature)
  );
}

function isProjectRecord(v: unknown): v is ProjectRecord {
  return (
    isRecord(v) &&
    typeof v.id === 'string' &&
    v.id !== '' &&
    typeof v.name === 'string' &&
    typeof v.nameLocked === 'boolean' &&
    typeof v.createdAt === 'string' &&
    isIdentity(v.identity)
  );
}

/** Normalizes any index entry; missing project fields become '' / 0 and are filled in by classification. */
function toMeta(s: { [K in keyof SnapshotMeta]?: unknown } & Omit<SnapshotMeta, 'projectId' | 'rev'>): SnapshotMeta {
  return {
    seq: s.seq,
    timestamp: s.timestamp,
    sourceName: s.sourceName,
    hash: s.hash,
    componentCount: s.componentCount,
    netCount: s.netCount,
    projectId: typeof s.projectId === 'string' ? s.projectId : '',
    rev: typeof s.rev === 'number' && Number.isInteger(s.rev) ? s.rev : 0,
    ...(typeof s.sourceDir === 'string' && s.sourceDir !== '' ? { sourceDir: s.sourceDir } : {}),
    ...(typeof s.note === 'string' && s.note !== '' ? { note: s.note } : {}),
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

/** Identity used when a snapshot's model cannot be read: derived from the file name only. */
function fallbackIdentity(sourceName: string): ProjectIdentity {
  const stem = sourceStem(sourceName);
  return { primaryKey: `FILE:${stem.toUpperCase().replace(/\s+/g, '')}`, primaryName: stem, primaryIsChip: false, secondaryKeys: [], signature: [] };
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
  private projects: ProjectRecord[] = [];
  private fileNames = new Map<number, string>();
  /** Serializes every write, so several watchers can feed one store at the same time. */
  private lock: Promise<unknown> = Promise.resolve();

  private constructor(
    readonly folder: string,
    private readonly storeDir: string,
  ) {}

  /** The directory that holds index.json, projects.json and the snapshot files. */
  get dir(): string {
    return this.storeDir;
  }

  /** Opens (does not create) the store kept inside a watched folder (`<folder>/.spicerewind`). Never throws for corrupt data. */
  static async open(folder: string): Promise<SnapshotStore> {
    const store = new SnapshotStore(folder, join(folder, STORE_DIR_NAME));
    await store.load();
    return store;
  }

  /** Opens (does not create) a store kept in `dir` itself, for example one shared by several watched folders. */
  static async openAt(dir: string): Promise<SnapshotStore> {
    const store = new SnapshotStore(dir, dir);
    await store.load();
    return store;
  }

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.lock.then(fn, fn);
    this.lock = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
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

    await this.loadProjects();

    let indexExisted = false;
    let indexOk = false;
    try {
      const raw = await readFile(join(this.dir, INDEX_FILE), 'utf8');
      indexExisted = true;
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.every(isBaseMeta)) {
        this.index = parsed.map((m) => toMeta(m as never)).sort((a, b) => a.seq - b.seq);
        indexOk = true;
      } else {
        this.warn('INDEX_CORRUPT', `Snapshot index ${join(this.dir, INDEX_FILE)} has an invalid structure; rebuilding from version files`);
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        indexExisted = true;
        this.warn('INDEX_CORRUPT', `Snapshot index ${join(this.dir, INDEX_FILE)} is unreadable (${errMsg(e)}); rebuilding from version files`);
      } else if (versionFiles.length > 0) {
        this.warn('INDEX_MISSING', `Snapshot index missing in ${this.dir}; rebuilding from version files`);
      } else {
        return;
      }
    }
    if (!indexOk) await this.rebuildIndex(versionFiles);
    await this.ensureClassified(indexOk && indexExisted);
    if (!indexOk) {
      // A rebuilt index is written back so the next open is clean.
      try {
        await this.persist();
      } catch (e) {
        this.warn('INDEX_REWRITE_FAILED', `Could not rewrite snapshot index in ${this.dir}: ${errMsg(e)}`);
      }
    }
  }

  private async loadProjects(): Promise<void> {
    try {
      const raw = await readFile(join(this.dir, PROJECTS_FILE), 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.every(isProjectRecord)) this.projects = parsed;
      else this.warn('PROJECTS_CORRUPT', `Project list ${join(this.dir, PROJECTS_FILE)} has an invalid structure; projects will be rebuilt`);
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        this.warn('PROJECTS_CORRUPT', `Project list ${join(this.dir, PROJECTS_FILE)} is unreadable (${errMsg(e)}); projects will be rebuilt`);
      }
    }
  }

  private async rebuildIndex(versionFiles: string[]): Promise<void> {
    const metas: SnapshotMeta[] = [];
    for (const n of versionFiles) {
      const snap = await this.readSnapshotFile(n);
      if (snap) metas.push(toMeta(snap));
    }
    metas.sort((a, b) => a.seq - b.seq);
    this.index = metas;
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

  // ---- classification -------------------------------------------------------------------------------

  private nextProjectId(): string {
    let max = 0;
    for (const p of this.projects) {
      const m = /^p(\d+)$/.exec(p.id);
      if (m) max = Math.max(max, Number(m[1]));
    }
    return `p${max + 1}`;
  }

  /** The existing project that `identity` belongs to (best score among matches), if any. */
  private findProject(identity: ProjectIdentity): ProjectRecord | undefined {
    let best: { p: ProjectRecord; score: number } | undefined;
    for (const p of this.projects) {
      const m = matchProjects(p.identity, identity);
      if (m.same && (!best || m.score > best.score)) best = { p, score: m.score };
    }
    return best?.p;
  }

  /** Puts a version with this identity into a matching project (updating it) or a new one. */
  private assign(identity: ProjectIdentity, timestamp: string): { project: ProjectRecord; created: boolean } {
    const found = this.findProject(identity);
    if (found) {
      found.identity = identity;
      return { project: found, created: false };
    }
    const project: ProjectRecord = {
      id: this.nextProjectId(),
      name: identity.primaryName,
      nameLocked: false,
      identity,
      createdAt: timestamp,
    };
    this.projects.push(project);
    return { project, created: true };
  }

  private recomputeRevs(): void {
    const counters = new Map<string, number>();
    for (const m of [...this.index].sort((a, b) => a.seq - b.seq)) {
      const n = (counters.get(m.projectId) ?? 0) + 1;
      counters.set(m.projectId, n);
      m.rev = n;
    }
  }

  private async identityOfSeq(meta: SnapshotMeta): Promise<ProjectIdentity> {
    const fileName = this.fileNames.get(meta.seq);
    const snap = fileName ? await this.readSnapshotFile(fileName) : undefined;
    return snap ? identifyProject(snap.model) : fallbackIdentity(meta.sourceName);
  }

  /**
   * Assigns every snapshot without a valid project to a project (this is also the migration of stores created
   * before projects existed). Writes the result; a failed write is reported as a warning and the in-memory
   * state stays valid.
   */
  private async ensureClassified(hadValidIndexFile: boolean): Promise<void> {
    const known = new Set(this.projects.map((p) => p.id));
    const pending = this.index.filter((m) => !known.has(m.projectId));
    if (pending.length === 0) {
      // Keep stored revision numbers (gaps after a cleanup are expected); renumber only invalid or duplicate ones.
      if (!this.revsValid()) this.recomputeRevs();
      return;
    }
    // Old project assignments that point at missing projects cannot be trusted; classify those again.
    for (const m of pending) m.projectId = '';
    const legacy = pending.length === this.index.length;
    if (legacy) this.projects = [];
    if (hadValidIndexFile && legacy) {
      try {
        await copyFile(join(this.dir, INDEX_FILE), join(this.dir, LEGACY_INDEX_FILE));
      } catch (e) {
        this.warn('MIGRATION_BACKUP_FAILED', `Could not back up the old index before migrating: ${errMsg(e)}`);
      }
    }
    for (const meta of pending) {
      const identity = await this.identityOfSeq(meta);
      meta.projectId = this.assign(identity, meta.timestamp).project.id;
    }
    this.pruneEmptyProjects();
    this.recomputeRevs();
    try {
      await this.persist();
    } catch (e) {
      this.warn('INDEX_REWRITE_FAILED', `Could not save the project assignment in ${this.dir}: ${errMsg(e)}`);
    }
  }

  /** True when every version has a positive revision number, unique and increasing with seq inside its project. */
  private revsValid(): boolean {
    const last = new Map<string, number>();
    for (const m of [...this.index].sort((x, y) => x.seq - y.seq)) {
      if (!Number.isInteger(m.rev) || m.rev <= 0 || m.rev <= (last.get(m.projectId) ?? 0)) return false;
      last.set(m.projectId, m.rev);
    }
    return true;
  }

  private pruneEmptyProjects(): void {
    const used = new Set(this.index.map((m) => m.projectId));
    this.projects = this.projects.filter((p) => used.has(p.id));
  }

  private async persist(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await atomicWrite(join(this.dir, PROJECTS_FILE), JSON.stringify(this.projects, null, 2));
    await atomicWrite(join(this.dir, INDEX_FILE), JSON.stringify(this.index, null, 2));
  }

  // ---- queries --------------------------------------------------------------------------------------

  /** Timeline ordered by sequence number; `projectId` restricts it to one project. */
  listVersions(projectId?: string): SnapshotMeta[] {
    return this.index.filter((m) => projectId === undefined || m.projectId === projectId).map((m) => ({ ...m }));
  }

  /** Projects, most recently updated first. */
  listProjects(): ProjectInfo[] {
    const infos: ProjectInfo[] = [];
    for (const p of this.projects) {
      const metas = this.index.filter((m) => m.projectId === p.id);
      const last = metas[metas.length - 1];
      if (!last) continue;
      infos.push({ ...p, versionCount: metas.length, latestSeq: last.seq, latestTimestamp: last.timestamp });
    }
    return infos.sort((a, b) => b.latestSeq - a.latestSeq);
  }

  getProject(projectId: string): ProjectInfo | undefined {
    return this.listProjects().find((p) => p.id === projectId);
  }

  /** Loads one full snapshot; undefined when unknown or its file is invalid (a warning is recorded). */
  async getVersion(seq: number): Promise<Snapshot | undefined> {
    const meta = this.index.find((m) => m.seq === seq);
    if (!meta) return undefined;
    const fileName = this.fileNames.get(seq);
    if (!fileName) {
      this.warn('SNAPSHOT_INVALID', `Snapshot file for sequence ${seq} not found in ${this.dir}`);
      return undefined;
    }
    const snap = await this.readSnapshotFile(fileName);
    // The index is the source of truth for project and revision (they change on merge/split).
    return snap
      ? {
          ...snap,
          projectId: meta.projectId,
          rev: meta.rev,
          ...(meta.sourceDir !== undefined ? { sourceDir: meta.sourceDir } : {}),
          ...(meta.note !== undefined ? { note: meta.note } : {}),
        }
      : undefined;
  }

  /** Latest snapshot meta overall, or of one project. */
  latestMeta(projectId?: string): SnapshotMeta | undefined {
    for (let i = this.index.length - 1; i >= 0; i--) {
      const m = this.index[i];
      if (m && (projectId === undefined || m.projectId === projectId)) return { ...m };
    }
    return undefined;
  }

  async latest(projectId?: string): Promise<Snapshot | undefined> {
    const meta = this.latestMeta(projectId);
    return meta ? this.getVersion(meta.seq) : undefined;
  }

  private latestPerProject(): SnapshotMeta[] {
    const out: SnapshotMeta[] = [];
    for (const p of this.projects) {
      const m = this.latestMeta(p.id);
      if (m) out.push(m);
    }
    return out;
  }

  // ---- writes ---------------------------------------------------------------------------------------

  /**
   * Parses `text`, classifies it into a project and writes a new snapshot, unless it is hash-equal to the latest
   * snapshot of a project (or, for `initialScan`, to any stored snapshot) or fails to parse (existing snapshots
   * stay untouched). Throws SnapshotWriteError on I/O failure.
   */
  addVersion(sourcePath: string, text: string, options: AddVersionOptions = {}): Promise<AddVersionResult> {
    return this.exclusive(() => this.addVersionLocked(sourcePath, text, options));
  }

  private async addVersionLocked(sourcePath: string, text: string, options: AddVersionOptions): Promise<AddVersionResult> {
    const sourceName = basename(sourcePath);
    const hash = hashText(text);

    const known = options.initialScan ? this.index.find((m) => m.hash === hash) : this.latestPerProject().find((m) => m.hash === hash);
    if (known) return { status: 'duplicate', meta: { ...known }, warnings: [] };

    const parsed = parseNetlist(text, sourceName);
    if (!parsed.ok) {
      return { status: 'parse-error', error: parsed.error, warnings: parsed.warnings };
    }
    const model = parsed.value;
    const spice = generateSpice(model);
    const identity = identifyProject(model);

    // Work on copies so a failed write leaves the in-memory state unchanged.
    const savedProjects = this.projects;
    this.projects = this.projects.map((p) => ({ ...p }));
    const timestamp = new Date().toISOString();
    const { project, created } = this.assign(identity, timestamp);

    const maxSeq = Math.max(0, ...this.index.map((m) => m.seq), ...this.fileNames.keys());
    const meta: SnapshotMeta = {
      seq: maxSeq + 1,
      timestamp,
      sourceName,
      hash,
      componentCount: model.components.length,
      netCount: model.nets.length,
      projectId: project.id,
      // Highest revision + 1 (not the count): old versions may have been cleaned up.
      rev: Math.max(0, ...this.index.filter((m) => m.projectId === project.id).map((m) => m.rev)) + 1,
      sourceDir: dirname(sourcePath),
    };
    const fileName = versionFileName(meta.seq, sourceName);
    const snapshot: Snapshot = { ...meta, spice, model };
    const savedIndex = this.index;
    this.index = [...this.index, meta];

    try {
      await mkdir(this.dir, { recursive: true });
      await atomicWrite(join(this.dir, fileName), JSON.stringify(snapshot, null, 2));
      await this.persist();
    } catch (e) {
      this.projects = savedProjects;
      this.index = savedIndex;
      console.error(`snapshotStore: write failed in ${this.dir}: ${errMsg(e)}`);
      throw new SnapshotWriteError(this.dir, e);
    }
    this.fileNames.set(meta.seq, fileName);
    return { status: 'created', meta: { ...meta }, warnings: parsed.warnings, projectCreated: created };
  }

  /** Renames a project. An empty name unlocks it and restores the automatic name. */
  renameProject(projectId: string, name: string): Promise<ProjectInfo> {
    return this.exclusive(() => this.renameProjectLocked(projectId, name));
  }

  private async renameProjectLocked(projectId: string, name: string): Promise<ProjectInfo> {
    const p = this.projects.find((x) => x.id === projectId);
    if (!p) throw new Error(`Unknown project: ${projectId}`);
    const trimmed = typeof name === 'string' ? name.trim() : '';
    const before = { name: p.name, nameLocked: p.nameLocked };
    p.name = trimmed === '' ? p.identity.primaryName : trimmed;
    p.nameLocked = trimmed !== '';
    try {
      await this.persist();
    } catch (e) {
      p.name = before.name;
      p.nameLocked = before.nameLocked;
      throw new SnapshotWriteError(this.dir, e);
    }
    const info = this.getProject(projectId);
    if (!info) throw new Error(`Project ${projectId} has no versions`);
    return info;
  }

  /** Moves every version of `fromId` into `intoId` and removes `fromId`. */
  mergeProjects(fromId: string, intoId: string): Promise<ProjectInfo> {
    return this.exclusive(() => this.mergeProjectsLocked(fromId, intoId));
  }

  private async mergeProjectsLocked(fromId: string, intoId: string): Promise<ProjectInfo> {
    if (fromId === intoId) throw new Error('Cannot merge a project into itself');
    const from = this.projects.find((p) => p.id === fromId);
    const into = this.projects.find((p) => p.id === intoId);
    if (!from) throw new Error(`Unknown project: ${fromId}`);
    if (!into) throw new Error(`Unknown project: ${intoId}`);
    const fromLatest = this.latestMeta(fromId);
    const intoLatest = this.latestMeta(intoId);
    const savedIndex = this.index;
    const savedProjects = this.projects;
    const savedIdentity = into.identity;
    this.index = this.index.map((m) => (m.projectId === fromId ? { ...m, projectId: intoId } : { ...m }));
    this.projects = this.projects.filter((p) => p.id !== fromId);
    if (fromLatest && intoLatest && fromLatest.seq > intoLatest.seq) into.identity = from.identity;
    this.recomputeRevs();
    try {
      await this.persist();
    } catch (e) {
      this.index = savedIndex;
      this.projects = savedProjects;
      into.identity = savedIdentity;
      throw new SnapshotWriteError(this.dir, e);
    }
    const info = this.getProject(intoId);
    if (!info) throw new Error(`Project ${intoId} has no versions`);
    return info;
  }

  /** Moves one version into a new project of its own (for a version that was filed under the wrong project). */
  splitVersion(seq: number): Promise<ProjectInfo> {
    return this.exclusive(() => this.splitVersionLocked(seq));
  }

  /** Sets (or, with an empty text, clears) the remark of a version. */
  setNote(seq: number, note: string): Promise<SnapshotMeta> {
    return this.exclusive(async () => {
      const meta = this.index.find((m) => m.seq === seq);
      if (!meta) throw new Error(`Unknown snapshot sequence number: ${seq}`);
      const text = typeof note === 'string' ? note.trim().slice(0, MAX_NOTE_CHARS) : '';
      const before = meta.note;
      if (text === '') delete meta.note;
      else meta.note = text;
      try {
        await this.persist();
      } catch (e) {
        if (before === undefined) delete meta.note;
        else meta.note = before;
        throw new SnapshotWriteError(this.dir, e);
      }
      return { ...meta };
    });
  }

  private async splitVersionLocked(seq: number): Promise<ProjectInfo> {
    const meta = this.index.find((m) => m.seq === seq);
    if (!meta) throw new Error(`Unknown snapshot sequence number: ${seq}`);
    const siblings = this.index.filter((m) => m.projectId === meta.projectId);
    if (siblings.length < 2) throw new Error('This version is the only one in its project');
    const identity = await this.identityOfSeq(meta);
    const oldProject = this.projects.find((p) => p.id === meta.projectId);
    const remainingLatest = [...siblings].reverse().find((m) => m.seq !== seq);
    const oldIdentity = remainingLatest && oldProject ? await this.identityOfSeq(remainingLatest) : undefined;

    const savedIndex = this.index;
    const savedProjects = this.projects;
    const newProject: ProjectRecord = {
      id: this.nextProjectId(),
      name: identity.primaryName,
      nameLocked: false,
      identity,
      createdAt: meta.timestamp,
    };
    this.projects = [...this.projects.map((p) => (p.id === meta.projectId && oldIdentity ? { ...p, identity: oldIdentity } : { ...p })), newProject];
    this.index = this.index.map((m) => (m.seq === seq ? { ...m, projectId: newProject.id } : { ...m }));
    this.recomputeRevs();
    try {
      await this.persist();
    } catch (e) {
      this.index = savedIndex;
      this.projects = savedProjects;
      throw new SnapshotWriteError(this.dir, e);
    }
    const info = this.getProject(newProject.id);
    if (!info) throw new Error(`Project ${newProject.id} has no versions`);
    return info;
  }

  /** Versions saved before `cutoffMs` that `pruneBefore` would remove (the newest version of each project is kept). */
  prunableBefore(cutoffMs: number): SnapshotMeta[] {
    const keep = new Set(this.latestPerProject().map((m) => m.seq));
    return this.index.filter((m) => !keep.has(m.seq) && Date.parse(m.timestamp) < cutoffMs).map((m) => ({ ...m }));
  }

  /**
   * Deletes the versions saved before `cutoffMs`, except the newest version of each project, so no project
   * disappears and an unchanged design is still recognized. Revision numbers of the kept versions do not change.
   * The index is written first; snapshot files that cannot be deleted are reported and removed on a later run.
   */
  pruneBefore(cutoffMs: number): Promise<{ removed: number; failedFiles: number }> {
    return this.exclusive(async () => {
      const victims = this.prunableBefore(cutoffMs);
      if (victims.length === 0) return { removed: 0, failedFiles: 0 };
      const gone = new Set(victims.map((m) => m.seq));
      const savedIndex = this.index;
      this.index = this.index.filter((m) => !gone.has(m.seq));
      try {
        await this.persist();
      } catch (e) {
        this.index = savedIndex;
        throw new SnapshotWriteError(this.dir, e);
      }
      let failedFiles = 0;
      for (const seq of gone) {
        const fileName = this.fileNames.get(seq);
        this.fileNames.delete(seq);
        if (!fileName) continue;
        try {
          await rm(join(this.dir, fileName), { force: true });
        } catch (e) {
          failedFiles++;
          console.error(`snapshotStore: cannot delete ${fileName}: ${errMsg(e)}`);
        }
      }
      return { removed: victims.length, failedFiles };
    });
  }

  /** Whether a file existed unchanged before `startedAtMs` (used by the watcher to detect the initial scan). */
  static async isOlderThan(filePath: string, startedAtMs: number): Promise<boolean> {
    const st = await stat(filePath);
    return st.mtimeMs < startedAtMs;
  }
}

/** Convenience wrapper matching the design's `open(folder)` entry point. */
export function openSnapshotStore(folder: string): Promise<SnapshotStore> {
  return SnapshotStore.open(folder);
}