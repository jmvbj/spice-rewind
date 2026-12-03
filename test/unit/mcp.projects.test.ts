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

describe('MCP server with several projects', () => {
  let tmp: string;
  let client: Client;

  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    tmp = await mkdtemp(join(tmpdir(), 'spicerewind-mcp-proj-'));
    const a = await readFile(join(SAMPLES, 'versionA.net'), 'utf8');
    const b = await readFile(join(SAMPLES, 'versionB.net'), 'utf8');
    const store = await SnapshotStore.open(tmp);
    await store.addVersion(join(tmp, 'a.net'), a); // seq 1, RP2354A
    await store.addVersion(join(tmp, 'b.net'), b); // seq 2, RP2354A
    await store.addVersion(join(tmp, 'x.net'), a.split('RP2354A').join('STM32F103C8')); // seq 3, other project
    const server = createServer(tmp);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'test', version: '0.0.0' });
    await Promise.all([server.connect(st), client.connect(ct)]);
  });

  afterEach(async () => {
    await client.close();
    vi.restoreAllMocks();
    await rm(tmp, { recursive: true, force: true });
  });

  it('list_projects names both projects', async () => {
    const r = await call(client, 'list_projects');
    expect(r.isError).toBe(false);
    expect(r.text).toContain('RP2354A');
    expect(r.text).toContain('STM32F103C8');
  });

  it('get_diff for a named project compares only versions of that project', async () => {
    const r = await call(client, 'get_diff', { project: 'rp2354a' });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('project RP2354A');
    expect(r.text).toContain('- R13');
  });

  it('get_diff without arguments uses the project of the latest snapshot and explains when it has one version', async () => {
    const r = await call(client, 'get_diff');
    expect(r.isError).toBe(true);
    expect(r.text).toContain('no earlier version in its project');
  });

  it('get_diff refuses to compare snapshots of different projects', async () => {
    const r = await call(client, 'get_diff', { from: 1, to: 3 });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('different projects');
  });

  it('rejects an unknown project and lists the available ones', async () => {
    const r = await call(client, 'get_latest_spice', { project: 'nope' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('Available projects');
  });

  it('get_latest_spice of a project returns that project\'s latest snapshot', async () => {
    const r = await call(client, 'get_latest_spice', { project: 'RP2354A' });
    expect(r.isError).toBe(false);
    expect(r.text).not.toContain('STM32F103C8');
  });
});