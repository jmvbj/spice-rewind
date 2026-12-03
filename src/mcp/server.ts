// MCP stdio server: get_latest_spice, get_diff, run_audit over the snapshot store (Requirement 9).
// stdout carries only MCP protocol frames; all diagnostics go to stderr.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { audit, diffModels, formatAuditFindings, formatDiffReport, generateSpice, parseNetlist } from '../core/index';
import type { NetlistModel } from '../core/index';
import { parseSpice } from '../core/parseSpice';
import { DEFAULT_RULES } from '../core/rules';
import { SnapshotStore, STORE_DIR_NAME } from '../node/snapshotStore';
import type { ProjectInfo } from '../node/snapshotStore';

export const FOLDER_ENV = 'SPICE_REWIND_FOLDER';

interface ToolResult {
  [key: string]: unknown;
  content: { type: 'text'; text: string }[];
  isError?: boolean;
}

function ok(text: string): ToolResult {
  return { content: [{ type: 'text', text }] };
}

function fail(message: string): ToolResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Loads a netlist or Canonical_SPICE file into a model; throws a readable Error on failure. */
function loadModelFromFile(file: string): { model: NetlistModel; spice: string } {
  const path = resolve(file);
  if (!existsSync(path)) throw new Error(`File not found: ${path}`);
  let text: string;
  try {
    text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
  } catch (e) {
    throw new Error(`Cannot read file "${path}": ${errMsg(e)}`);
  }
  const isSpice = text.trimStart().startsWith('*');
  const result = isSpice ? parseSpice(text) : parseNetlist(text, path);
  if (!result.ok) throw new Error(`${path}: ${result.error.code}: ${result.error.message}`);
  return { model: result.value, spice: isSpice ? text : generateSpice(result.value) };
}

const folderField = z
  .string()
  .optional()
  .describe(
    `Snapshot store: either the store directory itself (the one with index.json, shown in the app's settings) or a folder that contains a .spicerewind store. Defaults to the server's configured folder.`,
  );

/** The shared store directory of the desktop app, or the `.spicerewind` store inside a watched folder. */
function openStoreIn(dir: string): Promise<SnapshotStore> {
  return existsSync(join(dir, 'index.json')) || existsSync(join(dir, 'projects.json'))
    ? SnapshotStore.openAt(dir)
    : SnapshotStore.open(dir);
}

const projectField = z
  .string()
  .optional()
  .describe('Project id or name (see list_projects). Defaults to the project of the latest snapshot. Versions of different projects are never compared.');

export function createServer(defaultFolder?: string): McpServer {
  const server = new McpServer({ name: 'spice-rewind', version: '0.1.0' });

  const resolveFolder = (folder?: string): string =>
    resolve(folder ?? defaultFolder ?? process.env[FOLDER_ENV] ?? process.cwd());

  /** Opens the store; returns an error result when it is missing or empty (names the directory). */
  async function openStore(folder?: string): Promise<{ store: SnapshotStore } | { error: ToolResult }> {
    const dir = resolveFolder(folder);
    const store = await openStoreIn(dir);
    if (store.listVersions().length === 0) {
      return { error: fail(`No snapshots exist. Expected snapshot store directory: ${store.dir} (watched folder: ${dir}, store name ${STORE_DIR_NAME})`) };
    }
    return { store };
  }

  function unknownSeq(store: SnapshotStore, seq: number): ToolResult {
    const available = store.listVersions().map((m) => m.seq).join(', ');
    return fail(`Unknown sequence number ${seq}. Available sequence numbers: ${available}`);
  }

  function describeProjects(store: SnapshotStore): string {
    return store
      .listProjects()
      .map((p) => `${p.id} "${p.name}" (${p.versionCount} versions, latest #${p.latestSeq})`)
      .join('; ');
  }

  /** Finds a project by id or (case-insensitive) name. */
  function findProject(store: SnapshotStore, ref: string): ProjectInfo | undefined {
    const list = store.listProjects();
    return list.find((p) => p.id === ref) ?? list.find((p) => p.name.toLowerCase() === ref.toLowerCase());
  }

  /**
   * Which project a call is about: the given project, else the project of the given snapshot, else the project
   * of the latest snapshot.
   */
  function scopeOf(store: SnapshotStore, projectRef?: string, seq?: number): { projectId: string } | { error: ToolResult } {
    if (projectRef) {
      const p = findProject(store, projectRef);
      if (!p) return { error: fail(`Unknown project "${projectRef}". Available projects: ${describeProjects(store)}`) };
      return { projectId: p.id };
    }
    const meta = seq === undefined ? store.latestMeta() : store.listVersions().find((m) => m.seq === seq);
    if (!meta) return { error: seq === undefined ? fail('No snapshots exist.') : unknownSeq(store, seq) };
    return { projectId: meta.projectId };
  }

  server.registerTool(
    'list_projects',
    {
      title: 'List projects',
      description:
        'Lists the projects in the snapshot store. A project is one design, identified by its main chip; snapshots are grouped by project.',
      inputSchema: { folder: folderField },
    },
    async ({ folder }): Promise<ToolResult> => {
      try {
        const opened = await openStore(folder);
        if ('error' in opened) return opened.error;
        const lines = opened.store
          .listProjects()
          .map((p) => `${p.id}\t${p.name}\t${p.versionCount} versions\tlatest snapshot #${p.latestSeq} (${p.latestTimestamp})`);
        return ok(lines.join('\n'));
      } catch (e) {
        return fail(errMsg(e));
      }
    },
  );

  server.registerTool(
    'get_latest_spice',
    {
      title: 'Get latest Canonical_SPICE',
      description:
        'Returns the Canonical_SPICE text of the latest snapshot in the store (of one project when `project` is given), or of a netlist file when `file` is given.',
      inputSchema: {
        folder: folderField,
        project: projectField,
        file: z.string().optional().describe('Path to a netlist (.net) file to convert directly, bypassing the snapshot store.'),
      },
    },
    async ({ folder, project, file }): Promise<ToolResult> => {
      try {
        if (file) return ok(loadModelFromFile(file).spice);
        const opened = await openStore(folder);
        if ('error' in opened) return opened.error;
        let projectId: string | undefined;
        if (project) {
          const scope = scopeOf(opened.store, project);
          if ('error' in scope) return scope.error;
          projectId = scope.projectId;
        }
        const snap = await opened.store.latest(projectId);
        if (!snap) return fail(`Latest snapshot could not be read from ${opened.store.dir}`);
        return ok(snap.spice);
      } catch (e) {
        return fail(errMsg(e));
      }
    },
  );

  server.registerTool(
    'get_diff',
    {
      title: 'Get Diff_Report',
      description:
        'Returns the connectivity Diff_Report between two snapshots of the SAME project. Defaults to the previous snapshot versus the latest one of the latest snapshot\'s project.',
      inputSchema: {
        folder: folderField,
        project: projectField,
        from: z.number().int().optional().describe('Older snapshot sequence number.'),
        to: z.number().int().optional().describe('Newer snapshot sequence number.'),
        mode: z.enum(['designator', 'topology']).optional().describe('Diff mode (default designator).'),
      },
    },
    async ({ folder, project, from, to, mode }): Promise<ToolResult> => {
      try {
        const opened = await openStore(folder);
        if ('error' in opened) return opened.error;
        const { store } = opened;
        const scope = scopeOf(store, project, project ? undefined : to);
        if ('error' in scope) return scope.error;
        const seqs = store.listVersions(scope.projectId).map((m) => m.seq);
        const toSeq = to ?? seqs[seqs.length - 1];
        if (toSeq === undefined || !seqs.includes(toSeq)) {
          return to !== undefined && store.listVersions().some((m) => m.seq === to)
            ? fail(`Snapshot ${to} does not belong to the selected project; versions of different projects cannot be compared.`)
            : unknownSeq(store, toSeq ?? -1);
        }
        let fromSeq = from;
        if (fromSeq === undefined) {
          const idx = seqs.indexOf(toSeq);
          fromSeq = idx > 0 ? seqs[idx - 1] : undefined;
          if (fromSeq === undefined) {
            return fail(`At least two snapshots of one project are needed to diff; snapshot ${toSeq} has no earlier version in its project. Available sequence numbers in this project: ${seqs.join(', ')}`);
          }
        } else if (!store.listVersions().some((m) => m.seq === fromSeq)) {
          return unknownSeq(store, fromSeq);
        } else if (!seqs.includes(fromSeq)) {
          return fail(`Snapshots ${fromSeq} and ${toSeq} belong to different projects; versions of different projects cannot be compared.`);
        }
        const [a, b] = await Promise.all([store.getVersion(fromSeq), store.getVersion(toSeq)]);
        if (!a || !b) return fail(`Snapshot ${!a ? fromSeq : toSeq} could not be read from ${store.dir}`);
        const diff = diffModels(a.model, b.model, mode ?? 'designator');
        if (!diff.ok) return fail(`${diff.error.code}: ${diff.error.message}`);
        const name = store.getProject(scope.projectId)?.name ?? scope.projectId;
        const header = `# project ${name}: diff ${fromSeq} (${a.sourceName}) -> ${toSeq} (${b.sourceName}), mode: ${mode ?? 'designator'}\n`;
        return ok(header + formatDiffReport(diff.value));
      } catch (e) {
        return fail(errMsg(e));
      }
    },
  );

  server.registerTool(
    'run_audit',
    {
      title: 'Run hardware audit',
      description:
        'Runs the local hardware audit rules on the latest snapshot (or `seq`, or a netlist `file`) and returns the findings.',
      inputSchema: {
        folder: folderField,
        project: projectField,
        seq: z.number().int().optional().describe('Snapshot sequence number (default: latest of the project).'),
        changedNetsOnly: z
          .boolean()
          .optional()
          .describe('Keep only findings on nets touched by the diff against the previous snapshot of the same project.'),
        file: z.string().optional().describe('Path to a netlist (.net) file to audit directly, bypassing the snapshot store.'),
      },
    },
    async ({ folder, project, seq, changedNetsOnly, file }): Promise<ToolResult> => {
      try {
        if (file) {
          const { model } = loadModelFromFile(file);
          return ok(formatAuditFindings(audit(model, DEFAULT_RULES)));
        }
        const opened = await openStore(folder);
        if ('error' in opened) return opened.error;
        const { store } = opened;
        const scope = scopeOf(store, project, project ? undefined : seq);
        if ('error' in scope) return scope.error;
        const seqs = store.listVersions(scope.projectId).map((m) => m.seq);
        const target = seq ?? seqs[seqs.length - 1];
        if (target === undefined || !seqs.includes(target)) {
          return seq !== undefined && store.listVersions().some((m) => m.seq === seq)
            ? fail(`Snapshot ${seq} does not belong to the selected project.`)
            : unknownSeq(store, target ?? -1);
        }
        const snap = await store.getVersion(target);
        if (!snap) return fail(`Snapshot ${target} could not be read from ${store.dir}`);
        let changed: Set<string> | undefined;
        if (changedNetsOnly) {
          const idx = seqs.indexOf(target);
          const prevSeq = idx > 0 ? seqs[idx - 1] : undefined;
          const prev = prevSeq === undefined ? undefined : await store.getVersion(prevSeq);
          if (prev) {
            const diff = diffModels(prev.model, snap.model, 'designator');
            if (diff.ok) changed = new Set(diff.value.touchedNets);
          }
        }
        return ok(formatAuditFindings(audit(snap.model, DEFAULT_RULES, changed)));
      } catch (e) {
        return fail(errMsg(e));
      }
    },
  );

  return server;
}
/** Folder from the first non-flag CLI argument, else undefined (env / cwd are resolved per call). */
function folderFromArgs(argv: string[]): string | undefined {
  return argv.find((a) => !a.startsWith('-'));
}

async function main(): Promise<void> {
  const server = createServer(folderFromArgs(process.argv.slice(2)));
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('spice-rewind MCP server running on stdio');
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch (e) {
    console.error(`spice-rewind MCP: entry point check failed: ${errMsg(e)}`);
    return false;
  }
}

if (isEntryPoint()) {
  main().catch((e: unknown) => {
    console.error(`spice-rewind MCP server failed: ${errMsg(e)}`);
    process.exitCode = 1;
  });
}
