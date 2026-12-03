import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  clearApiKey,
  hasApiKey,
  loadAiSettings,
  loadApiKey,
  resolveAiConfig,
  sanitizeAiSettings,
  saveAiSettings,
  saveApiKey,
  type KeyCipher,
} from '../../src/main/aiConfig';
import { AI_PRESETS, CUSTOM_PROVIDER, findPreset } from '../../src/core/aiPresets';
import { chatCompletionsUrl } from '../../src/node/aiClient';

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'sr-ai-'));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

// Reversible stand-in for Electron safeStorage; the key is never stored as plain text.
const cipher = (available: boolean): KeyCipher => ({
  isAvailable: () => available,
  encrypt: (s) => Buffer.from(Buffer.from(s, 'utf8').reverse()),
  decrypt: (b) => Buffer.from(b).reverse().toString('utf8'),
});

describe('ai presets', () => {
  it('has unique slug ids, a custom entry, and valid https URLs', () => {
    const ids = AI_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(CUSTOM_PROVIDER);
    for (const p of AI_PRESETS) {
      expect(p.id).toMatch(/^[a-z][a-z0-9-]*$/);
      if (p.id === CUSTOM_PROVIDER) continue;
      expect(p.baseUrl.startsWith('https://')).toBe(true);
      expect(chatCompletionsUrl(p.baseUrl).ok).toBe(true);
    }
  });
  it('includes the requested providers', () => {
    for (const id of ['openai', 'anthropic', 'deepseek', 'kimi-cn', 'kimi-global', 'qwen', 'zhipu', 'doubao', 'gemini']) {
      expect(findPreset(id)).toBeDefined();
    }
  });
});

describe('ai settings', () => {
  it('returns defaults for missing or corrupt files and round-trips', async () => {
    const d = tmp();
    expect(await loadAiSettings(join(d, 'none.json'))).toEqual({ provider: 'openai', customBaseUrl: '', models: {} });
    writeFileSync(join(d, 'bad.json'), '{oops');
    expect((await loadAiSettings(join(d, 'bad.json'))).provider).toBe('openai');
    const f = join(d, 'sub', 'ai.json');
    const s = { provider: 'deepseek', customBaseUrl: 'https://x/v1', models: { deepseek: 'deepseek-reasoner' } };
    await saveAiSettings(f, s);
    expect(await loadAiSettings(f)).toEqual(s);
  });
  it('drops unknown providers and ill-typed fields', () => {
    expect(sanitizeAiSettings({ provider: 'nope', customBaseUrl: 5, models: { nope: 'x', openai: 3 } })).toEqual({
      provider: 'openai',
      customBaseUrl: '',
      models: {},
    });
    expect(sanitizeAiSettings(null).provider).toBe('openai');
  });
  it('migrates the first-version settings (baseUrl + model) to the custom provider', () => {
    expect(sanitizeAiSettings({ baseUrl: ' https://api.example.com/v1 ', model: ' m1 ' })).toEqual({
      provider: 'custom',
      customBaseUrl: 'https://api.example.com/v1',
      models: { custom: 'm1' },
    });
  });
  it('resolves the effective URL and model', () => {
    expect(resolveAiConfig({ provider: 'deepseek', customBaseUrl: 'ignored', models: {} })).toEqual({
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
    });
    expect(resolveAiConfig({ provider: 'qwen', customBaseUrl: '', models: { qwen: 'qwen-max' } }).model).toBe('qwen-max');
    expect(resolveAiConfig({ provider: 'custom', customBaseUrl: 'https://c/v1', models: {} })).toEqual({ baseUrl: 'https://c/v1', model: '' });
    expect(resolveAiConfig({ provider: 'doubao', customBaseUrl: '', models: {} }).model).toBe('');
  });
});

describe('api key storage', () => {
  it('stores the key encrypted and reads it back', async () => {
    const f = join(tmp(), 'key.bin');
    expect(await hasApiKey(f)).toBe(false);
    expect(await loadApiKey(f, cipher(true))).toBeNull();
    await saveApiKey(f, 'sk-secret', cipher(true));
    expect(await hasApiKey(f)).toBe(true);
    expect(readFileSync(f).toString('utf8')).not.toContain('sk-secret');
    expect(await loadApiKey(f, cipher(true))).toBe('sk-secret');
    await clearApiKey(f);
    expect(await hasApiKey(f)).toBe(false);
  });
  it('keeps one independent key file per provider', async () => {
    const d = tmp();
    await saveApiKey(join(d, 'ai-key-openai.bin'), 'k-openai', cipher(true));
    await saveApiKey(join(d, 'ai-key-qwen.bin'), 'k-qwen', cipher(true));
    expect(await loadApiKey(join(d, 'ai-key-openai.bin'), cipher(true))).toBe('k-openai');
    expect(await loadApiKey(join(d, 'ai-key-qwen.bin'), cipher(true))).toBe('k-qwen');
    await clearApiKey(join(d, 'ai-key-openai.bin'));
    expect(await hasApiKey(join(d, 'ai-key-qwen.bin'))).toBe(true);
  });
  it('refuses to write or read when secure storage is unavailable', async () => {
    const f = join(tmp(), 'key.bin');
    await expect(saveApiKey(f, 'sk-secret', cipher(false))).rejects.toThrow(/not available/);
    expect(await hasApiKey(f)).toBe(false);
    await saveApiKey(f, 'sk-secret', cipher(true));
    await expect(loadApiKey(f, cipher(false))).rejects.toThrow(/not available/);
  });
});

describe('api key storage with an asynchronous cipher (Electron safeStorage is async)', () => {
  const asyncCipher: KeyCipher = {
    isAvailable: async () => true,
    encrypt: async (s) => Buffer.from(Buffer.from(s, 'utf8').reverse()),
    decrypt: async (b) => Buffer.from(b).reverse().toString('utf8'),
  };
  it('round-trips and never writes the key in plain text', async () => {
    const f = join(tmp(), 'key.bin');
    await saveApiKey(f, 'sk-async', asyncCipher);
    expect(readFileSync(f).toString('utf8')).not.toContain('sk-async');
    expect(await loadApiKey(f, asyncCipher)).toBe('sk-async');
  });
  it('refuses when the asynchronous availability check says no', async () => {
    const f = join(tmp(), 'key.bin');
    await expect(saveApiKey(f, 'k', { ...asyncCipher, isAvailable: async () => false })).rejects.toThrow(/not available/);
  });
});
