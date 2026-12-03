// MCP stdio server: get_latest_spice, get_diff, run_audit over the snapshot store (Requirement 9).
// stdout carries only MCP protocol frames; all diagnostics go to stderr.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { audit, diffModels, formatAuditFindings, formatDiffReport, generateSpice, parseNetlist } from '../core/index';
import type { NetlistModel } from '../core/index';
import { parseSpice } from '../core/parseSpice';
import { DEFAULT_RULES } from '../core/rules';
import { SnapshotStore, STORE_DIR_NAME } from '../node/snapshotStore';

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
  .describe(`Watched folder containing the .spicerewind snapshot store. Defaults to the server's configured folder.`);

export function createServer(defaultFolder?: string): McpServer {
  const server = new McpServer({ name: 'spice-rewind', version: '0.1.0' });

  const resolveFolder = (folder?: string): string =>
    resolve(folder ?? defaultFolder ?? process.env[FOLDER_ENV] ?? process.cwd());

  /** Opens the store; returns an error result when it is missing or empty (names the directory). */
  async function openStore(folder?: string): Promise<{ store: SnapshotStore } | { error: ToolResult }> {
    const dir = resolveFolder(folder);
    const store = await SnapshotStore.open(dir);
    if (store.listVersions().length === 0) {
      return { error: fail(`No snapshots exist. Expected snapshot store directory: ${store.dir} (watched folder: ${dir}, store name ${STORE_DIR_NAME})`) };
    }
    return { store };
  }

  function unknownSeq(store: SnapshotStore, seq: number): ToolResult {
    const available = store.listVersions().map((m) => m.seq).join(', ');
    return fail(`Unknown sequence number ${seq}. Available sequence numbers: ${available}`);
  }

  server.registerTool(
    'get_latest_spice',
    {
      title: 'Get latest Canonical_SPICE',
      description:
        'Returns the Canonical_SPICE text of the latest snapshot in the store, or of a netlist file when `file` is given.',
      inputSchema: {
        folder: folderField,
        file: z.string().optional().describe('Path to a netlist (.net) file to convert directly, bypassing the snapshot store.'),
      },
    },
    async ({ folder, file }): Promise<ToolResult> => {
      try {
        if (file) return ok(loadModelFromFile(file).spice);
        const opened = await openStore(folder);
        if ('error' in opened) return opened.error;
        const snap = await opened.store.latest();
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
        'Returns the connectivity Diff_Report between two snapshots. Defaults to the previous snapshot versus the latest.',
      inputSchema: {
        folder: folderField,
        from: z.number().int().optional().describe('Older snapshot sequence number.'),
        to: z.number().int().optional().describe('Newer snapshot sequence number.'),
        mode: z.enum(['designator', 'topology']).optional().describe('Diff mode (default designator).'),
      },
    },
    async ({ folder, from, to, mode }): Promise<ToolResult> => {
      try {
        const opened = await openStore(folder);
        if ('error' in opened) return opened.error;
        const { store } = opened;
        const seqs = store.listVersions().map((m) => m.seq);
        const toSeq = to ?? seqs[seqs.length - 1];
        if (toSeq === undefined || !seqs.includes(toSeq)) return unknownSeq(store, toSeq ?? -1);
        let fromSeq = from;
        if (fromSeq === undefined) {
          const idx = seqs.indexOf(toSeq);
          fromSeq = idx > 0 ? seqs[idx - 1] : undefined;
          if (fromSeq === undefined) {
            return fail(`At least two snapshots are needed to diff; snapshot ${toSeq} has no earlier version. Available sequence numbers: ${seqs.join(', ')}`);
          }
        } else if (!seqs.includes(fromSeq)) {
          return unknownSeq(store, fromSeq);
        }
        const [a, b] = await Promise.all([store.getVersion(fromSeq), store.getVersion(toSeq)]);
        if (!a || !b) return fail(`Snapshot ${!a ? fromSeq : toSeq} could not be read from ${store.dir}`);
        const diff = diffModels(a.model, b.model, mode ?? 'designator');
        if (!diff.ok) return fail(`${diff.error.code}: ${diff.error.message}`);
        const header = `# diff ${fromSeq} (${a.sourceName}) -> ${toSeq} (${b.sourceName}), mode: ${mode ?? 'designator'}\n`;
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
        seq: z.number().int().optional().describe('Snapshot sequence number (default latest).'),
        changedNetsOnly: z
          .boolean()
          .optional()
          .describe('Keep only findings on nets touched by the diff against the previous snapshot.'),
        file: z.string().optional().describe('Path to a netlist (.net) file to audit directly, bypassing the snapshot store.'),
      },
    },
    async ({ folder, seq, changedNetsOnly, file }): Promise<ToolResult> => {
      try {
        if (file) {
          const { model } = loadModelFromFile(file);
          return ok(formatAuditFindings(audit(model, DEFAULT_RULES)));
        }
        const opened = await openStore(folder);
        if ('error' in opened) return opened.error;
        const { store } = opened;
        const seqs = store.listVersions().map((m) => m.seq);
        const target = seq ?? seqs[seqs.length - 1];
        if (target === undefined || !seqs.includes(target)) return unknownSeq(store, target ?? -1);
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
