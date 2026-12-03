import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer } from '../../src/mcp/server';
import { SnapshotStore } from '../../src/node/snapshotStore';

const SAMPLES = join(__dirname, '..', '..', 'samples');

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const res = await client.callTool({ name, arguments: args });
  const content = res.content as { type: string; text: string }[];
  return { isError: res.isError === true, text: content.map((c) => c.text).join('\n') };
}

describe('MCP server tools', () => {
  let tmp: string;
  let empty: string;
  let client: Client;

  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    tmp = await mkdtemp(join(tmpdir(), 'spicerewind-mcp-'));
    empty = await mkdtemp(join(tmpdir(), 'spicerewind-mcp-empty-'));
    const store = await SnapshotStore.open(tmp);
    for (const f of ['versionA.net', 'versionB.net']) {
      const r = await store.addVersion(join(tmp, 'design.net'), await readFile(join(SAMPLES, f), 'utf8'));
      expect(r.status).toBe('created');
    }
    const server = createServer(tmp);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'test', version: '0.0.0' });
    await Promise.all([server.connect(st), client.connect(ct)]);
  });

  afterEach(async () => {
    await client.close();
    vi.restoreAllMocks();
    await rm(tmp, { recursive: true, force: true });
    await rm(empty, { recursive: true, force: true });
  });

  it('lists the four tools', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['get_diff', 'get_latest_spice', 'list_projects', 'run_audit']);
  });

  it('get_latest_spice returns Canonical_SPICE', async () => {
    const r = await call(client, 'get_latest_spice');
    expect(r.isError).toBe(false);
    expect(r.text.startsWith('* source:')).toBe(true);
  });

  it('get_diff defaults to previous vs latest and reports R13 removal', async () => {
    const r = await call(client, 'get_diff');
    expect(r.isError).toBe(false);
    expect(r.text).toContain('- R13');
    const topo = await call(client, 'get_diff', { from: 1, to: 2, mode: 'topology' });
    expect(topo.isError).toBe(false);
  });

  it('run_audit reports the floating pin on IO2 and the changed-nets filter works', async () => {
    const r = await call(client, 'run_audit');
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/\[warn\] floating-pin/);
    expect(r.text).toContain('IO2');
    const changed = await call(client, 'run_audit', { changedNetsOnly: true });
    expect(changed.isError).toBe(false);
    expect(changed.text).not.toContain('IO2');
  });
  it('run_audit and get_latest_spice work on a file without a store', async () => {
    const file = join(SAMPLES, 'versionB.net');
    const a = await call(client, 'run_audit', { folder: empty, file });
    expect(a.isError).toBe(false);
    expect(a.text).toContain('IO2');
    const s = await call(client, 'get_latest_spice', { folder: empty, file });
    expect(s.text.startsWith('* source:')).toBe(true);
  });

  it('returns a tool error naming the directory for an empty store', async () => {
    const r = await call(client, 'get_latest_spice', { folder: empty });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('No snapshots exist');
    expect(r.text).toContain('.spicerewind');
  });

  it('returns a tool error listing available sequences for an unknown seq', async () => {
    const d = await call(client, 'get_diff', { from: 1, to: 99 });
    expect(d.isError).toBe(true);
    expect(d.text).toContain('Available sequence numbers: 1, 2');
    const a = await call(client, 'run_audit', { seq: 42 });
    expect(a.isError).toBe(true);
    expect(a.text).toContain('1, 2');
  });
});
