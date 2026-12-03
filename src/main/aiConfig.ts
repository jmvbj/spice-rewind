// Persisted AI connection settings. API keys are stored encrypted, one file per provider, and never leave the main process.
// No Electron import: the cipher is injected (main passes Electron safeStorage), so this is unit-testable.
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { AiConfig } from '../node/aiClient';
import { CUSTOM_PROVIDER, DEFAULT_PROVIDER, findPreset, isProviderId } from '../core/aiPresets';

/** What is saved on disk. The effective URL and model are derived with `resolveAiConfig`. */
export interface AiSettings {
  provider: string;
  /** Only used when provider is "custom". */
  customBaseUrl: string;
  /** Model name chosen per provider; a missing entry means "use the preset's first suggestion". */
  models: Record<string, string>;
}

export const DEFAULT_AI_SETTINGS: AiSettings = { provider: DEFAULT_PROVIDER, customBaseUrl: '', models: {} };

export interface KeyCipher {
  isAvailable(): boolean | Promise<boolean>;
  encrypt(plain: string): Buffer | Promise<Buffer>;
  decrypt(data: Buffer): string | Promise<string>;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Keeps only known, well-typed fields. Settings from the first version (baseUrl + model only) become the custom provider. */
export function sanitizeAiSettings(raw: unknown, base: AiSettings = DEFAULT_AI_SETTINGS): AiSettings {
  const r = isRecord(raw) ? raw : {};
  const models: Record<string, string> = {};
  for (const [id, name] of Object.entries(base.models)) if (isProviderId(id) && typeof name === 'string') models[id] = name;
  if (isRecord(r.models)) {
    for (const [id, name] of Object.entries(r.models)) {
      if (isProviderId(id) && typeof name === 'string') models[id] = name.trim();
    }
  }
  const legacy = r.provider === undefined && (typeof r.baseUrl === 'string' || typeof r.model === 'string');
  if (legacy) {
    if (typeof r.model === 'string') models[CUSTOM_PROVIDER] = r.model.trim();
    return {
      provider: CUSTOM_PROVIDER,
      customBaseUrl: typeof r.baseUrl === 'string' ? r.baseUrl.trim() : base.customBaseUrl,
      models,
    };
  }
  return {
    provider: isProviderId(r.provider) ? r.provider : base.provider,
    customBaseUrl: typeof r.customBaseUrl === 'string' ? r.customBaseUrl.trim() : base.customBaseUrl,
    models,
  };
}

/** Effective URL and model for the selected provider. */
export function resolveAiConfig(s: AiSettings): AiConfig {
  const preset = findPreset(s.provider);
  const baseUrl = s.provider === CUSTOM_PROVIDER ? s.customBaseUrl : (preset?.baseUrl ?? '');
  const model = s.models[s.provider] ?? preset?.models[0] ?? '';
  return { baseUrl, model };
}

async function atomicWrite(file: string, data: string | Buffer): Promise<void> {
  const tmp = `${file}.tmp`;
  try {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(tmp, data);
    await rename(tmp, file);
  } catch (e) {
    try {
      await rm(tmp, { force: true });
    } catch (cleanupErr) {
      console.error(`ai: failed to remove ${tmp}: ${cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr)}`);
    }
    throw e;
  }
}

/** Missing or corrupt file yields defaults (corruption is logged). */
export async function loadAiSettings(file: string): Promise<AiSettings> {
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      console.error(`ai: cannot read ${file}: ${e instanceof Error ? e.message : String(e)}`);
    }
    return sanitizeAiSettings({});
  }
  try {
    return sanitizeAiSettings(JSON.parse(raw));
  } catch (e) {
    console.error(`ai: ${file} is not valid JSON, using defaults: ${e instanceof Error ? e.message : String(e)}`);
    return sanitizeAiSettings({});
  }
}

export async function saveAiSettings(file: string, settings: AiSettings): Promise<void> {
  await atomicWrite(file, JSON.stringify(settings, null, 2));
}

/** Encrypts and stores the key. Throws when secure storage is unavailable (the key is never written in plain text). */
export async function saveApiKey(file: string, key: string, cipher: KeyCipher): Promise<void> {
  if (!(await cipher.isAvailable())) throw new Error('Secure key storage is not available on this system');
  await atomicWrite(file, await cipher.encrypt(key));
}

export async function clearApiKey(file: string): Promise<void> {
  await rm(file, { force: true });
}

export async function hasApiKey(file: string): Promise<boolean> {
  try {
    await readFile(file);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      console.error(`ai: cannot read ${file}: ${e instanceof Error ? e.message : String(e)}`);
    }
    return false;
  }
}

/** Returns the decrypted key, or null when none is stored. Throws when it exists but cannot be decrypted. */
export async function loadApiKey(file: string, cipher: KeyCipher): Promise<string | null> {
  let data: Buffer;
  try {
    data = await readFile(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
    throw e;
  }
  if (!(await cipher.isAvailable())) throw new Error('Secure key storage is not available on this system');
  return cipher.decrypt(data);
}