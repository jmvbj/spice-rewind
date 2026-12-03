import { describe, expect, it } from 'vitest';
import { chatCompletionsUrl, parseChatResponse, reviewWithAi, systemPrompt } from '../../src/node/aiClient';

const okBody = JSON.stringify({ choices: [{ message: { role: 'assistant', content: '1. R13 missing' } }] });
const cfg = { baseUrl: 'https://api.example.com/v1', model: 'm1' };

function fakeFetch(status: number, body: string, seen?: { url?: string; init?: RequestInit }): typeof fetch {
  return (async (url: unknown, init?: RequestInit) => {
    if (seen) {
      seen.url = String(url);
      seen.init = init;
    }
    return new Response(body, { status, statusText: status === 200 ? 'OK' : 'ERR' });
  }) as typeof fetch;
}

describe('chatCompletionsUrl', () => {
  it('appends /chat/completions and keeps an existing suffix', () => {
    expect(chatCompletionsUrl('https://api.example.com/v1')).toEqual({ ok: true, url: 'https://api.example.com/v1/chat/completions' });
    expect(chatCompletionsUrl('https://api.example.com/v1/')).toEqual({ ok: true, url: 'https://api.example.com/v1/chat/completions' });
    expect(chatCompletionsUrl('https://api.example.com/v1/chat/completions')).toEqual({ ok: true, url: 'https://api.example.com/v1/chat/completions' });
  });
  it('rejects empty, malformed, plain-http remote and credential URLs', () => {
    expect(chatCompletionsUrl('').ok).toBe(false);
    expect(chatCompletionsUrl(undefined).ok).toBe(false);
    expect(chatCompletionsUrl('not a url').ok).toBe(false);
    expect(chatCompletionsUrl('http://api.example.com/v1').ok).toBe(false);
    expect(chatCompletionsUrl('https://u:p@api.example.com/v1').ok).toBe(false);
  });
  it('allows http for localhost', () => {
    expect(chatCompletionsUrl('http://localhost:11434/v1')).toEqual({ ok: true, url: 'http://localhost:11434/v1/chat/completions' });
  });
});

describe('parseChatResponse', () => {
  it('returns the assistant text', () => {
    expect(parseChatResponse(okBody)).toEqual({ ok: true, text: '1. R13 missing' });
  });
  it('reports invalid JSON and missing content', () => {
    expect(parseChatResponse('{oops').ok).toBe(false);
    expect(parseChatResponse('{}').ok).toBe(false);
    expect(parseChatResponse(JSON.stringify({ choices: [{ message: { content: '  ' } }] })).ok).toBe(false);
  });
});

describe('reviewWithAi', () => {
  it('posts model, system prompt and pack with a bearer key', async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const r = await reviewWithAi({ config: cfg, apiKey: 'sk-secret', pack: 'PACK', lang: 'zh', fetchImpl: fakeFetch(200, okBody, seen) });
    expect(r).toEqual({ ok: true, text: '1. R13 missing' });
    expect(seen.url).toBe('https://api.example.com/v1/chat/completions');
    const headers = seen.init?.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer sk-secret');
    const body = JSON.parse(String(seen.init?.body)) as { model: string; messages: { role: string; content: string }[] };
    expect(body.model).toBe('m1');
    expect(body.messages[0]).toEqual({ role: 'system', content: systemPrompt('zh') });
    expect(body.messages[1]).toEqual({ role: 'user', content: 'PACK' });
  });
  it('returns HTTP errors without leaking the key', async () => {
    const r = await reviewWithAi({ config: cfg, apiKey: 'sk-secret', pack: 'P', lang: 'en', fetchImpl: fakeFetch(401, 'bad key sk-secret') });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toContain('HTTP 401');
      expect(r.error).not.toContain('sk-secret');
    }
  });
  it('validates inputs before any network call', async () => {
    const never = (async () => {
      throw new Error('must not be called');
    }) as typeof fetch;
    expect((await reviewWithAi({ config: { baseUrl: '', model: 'm' }, apiKey: 'k', pack: 'p', lang: 'en', fetchImpl: never })).ok).toBe(false);
    expect((await reviewWithAi({ config: { ...cfg, model: ' ' }, apiKey: 'k', pack: 'p', lang: 'en', fetchImpl: never })).ok).toBe(false);
    expect((await reviewWithAi({ config: cfg, apiKey: '', pack: 'p', lang: 'en', fetchImpl: never })).ok).toBe(false);
    expect((await reviewWithAi({ config: cfg, apiKey: 'k', pack: '  ', lang: 'en', fetchImpl: never })).ok).toBe(false);
  });
  it('turns network failures and timeouts into errors', async () => {
    const boom = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    const r1 = await reviewWithAi({ config: cfg, apiKey: 'k', pack: 'p', lang: 'en', fetchImpl: boom });
    expect(r1.ok).toBe(false);
    const hang = ((_url: unknown, init?: RequestInit) =>
      new Promise((_res, rej) => {
        init?.signal?.addEventListener('abort', () => rej(new Error('aborted')));
      })) as typeof fetch;
    const r2 = await reviewWithAi({ config: cfg, apiKey: 'k', pack: 'p', lang: 'en', fetchImpl: hang, timeoutMs: 20 });
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.error).toContain('timed out');
  });
});