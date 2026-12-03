// AI provider presets: fixed OpenAI-compatible base URLs plus suggested model names. Pure data, no imports.
// Base URLs are fixed per provider; model names change often, so they are only suggestions and stay editable.

export interface AiPreset {
  /** Stable id; also used in the key file name, so it must stay a plain slug. */
  id: string;
  label: string;
  /** Empty for the custom entry (the user supplies it). */
  baseUrl: string;
  /** Suggested model names; the first one is the default. */
  models: readonly string[];
}

export const CUSTOM_PROVIDER = 'custom';

export const AI_PRESETS: readonly AiPreset[] = [
  { id: 'openai', label: 'OpenAI (GPT)', baseUrl: 'https://api.openai.com/v1', models: ['gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6-luna'] },
  // Anthropic's OpenAI-compatibility layer (not the native /v1/messages API).
  { id: 'anthropic', label: 'Claude (Anthropic)', baseUrl: 'https://api.anthropic.com/v1', models: ['claude-sonnet-5'] },
  { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', models: ['deepseek-chat', 'deepseek-reasoner'] },
  { id: 'kimi-cn', label: 'Kimi (CN)', baseUrl: 'https://api.moonshot.cn/v1', models: ['kimi-k2.6', 'kimi-k3'] },
  { id: 'kimi-global', label: 'Kimi (Global)', baseUrl: 'https://api.moonshot.ai/v1', models: ['kimi-k2.6', 'kimi-k3'] },
  { id: 'qwen', label: 'Qwen / 通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', models: ['qwen-plus', 'qwen-max', 'qwen-turbo'] },
  { id: 'zhipu', label: 'GLM / 智谱', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', models: ['glm-5.1'] },
  // Doubao needs a model name or endpoint id (ep-...) enabled in the Volcano Ark console, so there is no default.
  { id: 'doubao', label: 'Doubao / 豆包', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', models: [] },
  { id: 'gemini', label: 'Gemini (Google)', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', models: ['gemini-3.5-flash'] },
  { id: CUSTOM_PROVIDER, label: 'Custom', baseUrl: '', models: [] },
];

export const DEFAULT_PROVIDER = 'openai';

export function findPreset(id: unknown): AiPreset | undefined {
  return typeof id === 'string' ? AI_PRESETS.find((p) => p.id === id) : undefined;
}

export function isProviderId(id: unknown): id is string {
  return findPreset(id) !== undefined;
}