// AI review client for OpenAI-compatible chat-completion endpoints.
// No Electron import: `fetch` is injectable so the logic is unit-testable. Never throws.

export interface AiConfig {
  baseUrl: string;
  model: string;
}

export type AiLang = 'en' | 'zh';
export type AiResult = { ok: true; text: string } | { ok: false; error: string };

export const AI_TIMEOUT_MS = 120_000;
const ERROR_SNIPPET_CHARS = 300;

const SYSTEM_PROMPT_EN =
  'You are a senior hardware engineer reviewing an EDA netlist. The user message contains review instructions, ' +
  'audit rules, a connectivity diff, automatic audit findings, the canonical SPICE netlist and an ASCII connection view. ' +
  'Base every statement on that data only; do not invent components or nets. ' +
  'Check for connectivity mistakes, missing pull-ups or decoupling capacitors, power/ground problems and risky changes between versions. ' +
  'Reply with a prioritized list (most severe first); each item must cite the designators and nets involved and suggest a fix. ' +
  'If nothing is wrong, say so explicitly.';

export function systemPrompt(lang: AiLang): string {
  return lang === 'zh' ? `${SYSTEM_PROMPT_EN} Write the answer in Simplified Chinese; keep designators and net names unchanged.` : SYSTEM_PROMPT_EN;
}

type UrlResult = { ok: true; url: string } | { ok: false; error: string };

/** Validates the base URL and returns the full chat-completions endpoint. */
export function chatCompletionsUrl(baseUrl: unknown): UrlResult {
  const raw = typeof baseUrl === 'string' ? baseUrl.trim() : '';
  if (raw === '') return { ok: false, error: 'API base URL is empty' };
  let u: URL;
  try {
    u = new URL(raw);
  } catch (e) {
    return { ok: false, error: `API base URL is not a valid URL: ${raw} (${e instanceof Error ? e.message : String(e)})` };
  }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) {
    return { ok: false, error: 'API base URL must use https (http is allowed only for localhost)' };
  }
  if (u.username !== '' || u.password !== '') return { ok: false, error: 'API base URL must not contain credentials' };
  u.search = '';
  u.hash = '';
  let path = u.pathname.replace(/\/+$/, '');
  if (!/\/chat\/completions$/.test(path)) path += '/chat/completions';
  u.pathname = path;
  return { ok: true, url: u.toString() };
}

/** Extracts the assistant text from a chat-completion response body. */
export function parseChatResponse(body: string): AiResult {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch (e) {
    return { ok: false, error: `Response is not valid JSON: ${e instanceof Error ? e.message : String(e)}` };
  }
  const root = typeof json === 'object' && json !== null ? (json as Record<string, unknown>) : {};
  const choices = Array.isArray(root.choices) ? root.choices : [];
  const first = typeof choices[0] === 'object' && choices[0] !== null ? (choices[0] as Record<string, unknown>) : {};
  const message = typeof first.message === 'object' && first.message !== null ? (first.message as Record<string, unknown>) : {};
  const content = message.content;
  if (typeof content === 'string' && content.trim() !== '') return { ok: true, text: content };
  return { ok: false, error: 'Response contains no assistant message (choices[0].message.content is missing or empty)' };
}

function redact(text: string, secret: string): string {
  const cut = text.length > ERROR_SNIPPET_CHARS ? `${text.slice(0, ERROR_SNIPPET_CHARS)}…` : text;
  return secret === '' ? cut : cut.split(secret).join('***');
}

export interface ReviewOptions {
  config: AiConfig;
  apiKey: string;
  /** The AI review pack text (sent as the user message). */
  pack: string;
  lang: AiLang;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** Sends the review pack to the configured model. All failures are returned as data. */
export async function reviewWithAi(opts: ReviewOptions): Promise<AiResult> {
  const target = chatCompletionsUrl(opts.config.baseUrl);
  if (!target.ok) return target;
  const model = typeof opts.config.model === 'string' ? opts.config.model.trim() : '';
  if (model === '') return { ok: false, error: 'Model name is empty' };
  if (typeof opts.apiKey !== 'string' || opts.apiKey === '') return { ok: false, error: 'API key is not set' };
  if (typeof opts.pack !== 'string' || opts.pack.trim() === '') return { ok: false, error: 'Review pack is empty' };

  const doFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? AI_TIMEOUT_MS;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await doFetch(target.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${opts.apiKey}` },
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          { role: 'system', content: systemPrompt(opts.lang) },
          { role: 'user', content: opts.pack },
        ],
      }),
      signal: ctrl.signal,
    });
    const body = await res.text();
    if (!res.ok) return { ok: false, error: `HTTP ${res.status} ${res.statusText}: ${redact(body, opts.apiKey)}` };
    return parseChatResponse(body);
  } catch (e) {
    if (ctrl.signal.aborted) return { ok: false, error: `Request timed out after ${Math.round(timeoutMs / 1000)} s` };
    const cause = e instanceof Error && e.cause instanceof Error ? ` (${e.cause.message})` : '';
    return { ok: false, error: redact(`Request failed: ${e instanceof Error ? e.message : String(e)}${cause}`, opts.apiKey) };
  } finally {
    clearTimeout(timer);
  }
}