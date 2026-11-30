/**
 * The providers a user can bring a key for. Four have fixed endpoints; the
 * fifth, `openai-compatible`, is the user's own server (Ollama, LM Studio,
 * vLLM, llama.cpp, any OpenAI-compatible API). Its address is never a synced
 * setting (a synced `baseUrl` once sent another plugin's keys to an
 * attacker): it is entered with the key and stored WITH it in the device's
 * secret store (`encodeByokEndpoint`), so whoever can change the address
 * already holds the key.
 *
 * Type imports only in this file: `scripts/byok-model-canary.mjs` runs it
 * under Node's type stripping, which cannot resolve extensionless value
 * imports. `__tests__/byok-ai-core/importRules.test.ts` enforces it.
 */
import type { ByokHttpRequest } from './transport';

export const BYOK_PROVIDER_IDS = ['openai', 'anthropic', 'gemini', 'openrouter', 'openai-compatible'] as const;
export type ByokProviderId = (typeof BYOK_PROVIDER_IDS)[number];

/** Value stored in `AIComment.meta.cli` and used as the executor provider id. */
export const BYOK_STORED_PROVIDER_IDS = [
  'openai-api',
  'anthropic-api',
  'gemini-api',
  'openrouter-api',
  'openai-compatible-api',
] as const;
export type ByokStoredProviderId = (typeof BYOK_STORED_PROVIDER_IDS)[number];

export interface ByokProviderSpec {
  id: ByokProviderId;
  storedId: ByokStoredProviderId;
  /** Brand. Stored comments say `<label> API`; engine pickers say `<label> (my key)`. */
  label: string;
  /** Origin plus API version prefix; request paths are appended to it. '' for a user endpoint. */
  baseUrl: string;
  keyPrefixHint: string;
  keyCreateUrl: string;
  billingUrl: string;
  privacyUrl: string;
  capabilities: { webSearch: boolean; deepResearch: boolean; streaming: boolean };
  /**
   * Show the data-use warning: on Gemini's free tier Google may use inputs and
   * outputs for training and human review, and EEA/UK/CH users need the paid tier.
   */
  dataUseNote: boolean;
  /**
   * The user's own server: the address comes from the stored credential
   * (`encodeByokEndpoint`), the key is optional, and there are no key,
   * billing or privacy pages and no model catalog.
   */
  userEndpoint: boolean;
}

/** URLs checked 2026-11-04 (OpenAI's dashboard blocks scripted checks; its URLs are the documented ones). */
export const BYOK_PROVIDERS: Readonly<Record<ByokProviderId, ByokProviderSpec>> = {
  openai: {
    id: 'openai',
    storedId: 'openai-api',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    keyPrefixHint: 'sk-',
    keyCreateUrl: 'https://platform.openai.com/api-keys',
    billingUrl: 'https://platform.openai.com/settings/organization/billing/overview',
    privacyUrl: 'https://openai.com/enterprise-privacy/',
    capabilities: { webSearch: true, deepResearch: true, streaming: true },
    dataUseNote: false,
    userEndpoint: false,
  },
  anthropic: {
    id: 'anthropic',
    storedId: 'anthropic-api',
    label: 'Anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    keyPrefixHint: 'sk-ant-',
    keyCreateUrl: 'https://platform.claude.com/settings/keys',
    billingUrl: 'https://platform.claude.com/settings/billing',
    privacyUrl: 'https://www.anthropic.com/legal/privacy',
    capabilities: { webSearch: true, deepResearch: false, streaming: true },
    dataUseNote: false,
    userEndpoint: false,
  },
  gemini: {
    id: 'gemini',
    storedId: 'gemini-api',
    label: 'Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    keyPrefixHint: 'AIza',
    keyCreateUrl: 'https://aistudio.google.com/apikey',
    billingUrl: 'https://aistudio.google.com/docs/billing',
    privacyUrl: 'https://aistudio.google.com/docs/terms',
    capabilities: { webSearch: true, deepResearch: true, streaming: true },
    dataUseNote: true,
    userEndpoint: false,
  },
  openrouter: {
    id: 'openrouter',
    storedId: 'openrouter-api',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyPrefixHint: 'sk-or-',
    keyCreateUrl: 'https://openrouter.ai/settings/keys',
    billingUrl: 'https://openrouter.ai/settings/credits',
    privacyUrl: 'https://openrouter.ai/privacy',
    capabilities: { webSearch: true, deepResearch: false, streaming: true },
    dataUseNote: false,
    userEndpoint: false,
  },
  'openai-compatible': {
    id: 'openai-compatible',
    storedId: 'openai-compatible-api',
    label: 'OpenAI-compatible',
    baseUrl: '',
    keyPrefixHint: '',
    keyCreateUrl: '',
    billingUrl: '',
    privacyUrl: '',
    // No web search: a local model asked to research would invent its sources.
    capabilities: { webSearch: false, deepResearch: false, streaming: true },
    dataUseNote: false,
    userEndpoint: true,
  },
};

/** Providers with a fixed endpoint: the only ones the model catalog and its canary cover. */
export const BYOK_CATALOG_PROVIDER_IDS = BYOK_PROVIDER_IDS.filter((provider) => !BYOK_PROVIDERS[provider].userEndpoint);

export function isByokProviderId(value: unknown): value is ByokProviderId {
  return typeof value === 'string' && (BYOK_PROVIDER_IDS as readonly string[]).includes(value);
}

export function isByokStoredProviderId(value: unknown): value is ByokStoredProviderId {
  return typeof value === 'string' && (BYOK_STORED_PROVIDER_IDS as readonly string[]).includes(value);
}

export function toStoredProviderId(provider: ByokProviderId): ByokStoredProviderId {
  return BYOK_PROVIDERS[provider].storedId;
}

export function fromStoredProviderId(stored: ByokStoredProviderId): ByokProviderId {
  return stored.slice(0, -'-api'.length) as ByokProviderId;
}

/** "OpenAI API": the label on stored comments; lower-cased and dash-joined it is the stored id again. */
export function byokCommentLabel(stored: ByokStoredProviderId): string {
  return `${BYOK_PROVIDERS[fromStoredProviderId(stored)].label} API`;
}

/**
 * `…abcd`, the only form of a key the UI shows. Too short to hide anything →
 * nothing. A user endpoint shows its address instead (`10.0.0.5:11434`).
 */
export function keyFingerprint(key: string): string {
  const endpoint = parseByokEndpoint(key);
  if (endpoint) return endpoint.baseUrl.replace(/^https?:\/\//, '').replace(/\/v1$/, '');
  const trimmed = key.trim();
  return trimmed.length >= 8 ? `…${trimmed.slice(-4)}` : '…';
}

/** What a user endpoint keeps in the device's secret store: its address and optional key, together. */
export interface ByokEndpoint {
  /** Normalized by `normalizeByokEndpointUrl`. */
  baseUrl: string;
  /** '' when the server takes no key (Ollama, LM Studio). */
  apiKey: string;
}

/**
 * `localhost:11434`, `http://10.0.0.5:11434/`, `…/v1/chat/completions` →
 * `http://10.0.0.5:11434/v1`: http(s) only, no user info, query or fragment;
 * a bare host gets `http://`, and an empty path gets `/v1` (where Ollama,
 * LM Studio, vLLM and llama.cpp serve the API). Null when it is not an address.
 * ponytail: a regex, not `URL` — Hermes' URL polyfill varies by RN version.
 */
export function normalizeByokEndpointUrl(input: string): string | null {
  let text = input.trim();
  if (!text) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `http://${text}`;
  const match = /^(https?):\/\/((?:\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::\d{1,5})?)(\/[^?#\s]*)?$/i.exec(text);
  if (!match) return null;
  const [, scheme = '', host = '', rawPath = ''] = match;
  const path = rawPath.replace(/\/+$/, '').replace(/\/(?:chat\/completions|completions|models)$/i, '') || '/v1';
  return `${scheme.toLowerCase()}://${host.toLowerCase()}${path}`;
}

/** The secret-store value for a user endpoint, or null when the address is not one. */
export function encodeByokEndpoint(input: { baseUrl: string; apiKey?: string | undefined }): string | null {
  const baseUrl = normalizeByokEndpointUrl(input.baseUrl);
  return baseUrl ? JSON.stringify({ v: 1, baseUrl, apiKey: (input.apiKey ?? '').trim() }) : null;
}

/** A stored user-endpoint credential, or null for anything else (a plain key, a malformed or foreign value). */
export function parseByokEndpoint(stored: string | null | undefined): ByokEndpoint | null {
  const text = stored?.trim();
  if (!text?.startsWith('{')) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const record = asRecord(raw);
  if (record?.v !== 1 || typeof record.baseUrl !== 'string' || typeof record.apiKey !== 'string') return null;
  const baseUrl = normalizeByokEndpointUrl(record.baseUrl);
  return baseUrl ? { baseUrl, apiKey: record.apiKey.trim() } : null;
}

export interface ByokModelInfo {
  id: string;
  label?: string;
  /** false = the provider says this model cannot use web search; absent = unknown. */
  webSearch?: boolean;
  contextWindow?: number;
}

export function byokAuthHeaders(provider: ByokProviderId, key: string): Record<string, string> {
  const apiKey = key.trim();
  switch (provider) {
    case 'openai':
      return { Authorization: `Bearer ${apiKey}` };
    case 'anthropic':
      return {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        // Without it Anthropic refuses calls from a browser or webview origin.
        'anthropic-dangerous-direct-browser-access': 'true',
      };
    case 'gemini':
      // Header only, never `?key=`: keeps keys out of URLs, logs and Sentry breadcrumbs.
      return { 'x-goog-api-key': apiKey };
    case 'openrouter':
      return {
        Authorization: `Bearer ${apiKey}`,
        'HTTP-Referer': 'https://social-archive.org',
        'X-Title': 'Social Archiver',
      };
    case 'openai-compatible':
      return apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  }
}

const MODEL_LIST_PATH: Readonly<Record<ByokProviderId, string>> = {
  openai: '/models',
  anthropic: '/models?limit=1000',
  gemini: '/models?pageSize=1000',
  openrouter: '/models',
  'openai-compatible': '/models',
};

function getRequest(provider: ByokProviderId, key: string, path: string, baseUrl: string): ByokHttpRequest {
  return {
    url: `${baseUrl}${path}`,
    method: 'GET',
    headers: byokAuthHeaders(provider, key),
  };
}

/**
 * A free call that proves the key works. Gemini answers a bad key with 400,
 * not 401; OpenRouter's `/key` also reports `is_free_tier`. `baseUrl` is the
 * user endpoint's address (`parseByokEndpoint`); fixed providers ignore it.
 */
export function validateKeyRequest(provider: ByokProviderId, key: string, baseUrl?: string): ByokHttpRequest {
  return getRequest(provider, key, provider === 'openrouter' ? '/key' : MODEL_LIST_PATH[provider], endpointBase(provider, baseUrl));
}

export function listModelsRequest(provider: ByokProviderId, key: string, baseUrl?: string): ByokHttpRequest {
  return getRequest(provider, key, MODEL_LIST_PATH[provider], endpointBase(provider, baseUrl));
}

/** The address requests go to: the fixed one, or the user endpoint's own. */
export function endpointBase(provider: ByokProviderId, baseUrl?: string): string {
  return BYOK_PROVIDERS[provider].userEndpoint ? (baseUrl ?? '') : BYOK_PROVIDERS[provider].baseUrl;
}

/** A prefix allowlist too, so a new media family (e.g. `sora-2`) never becomes a text default. */
const OPENAI_TEXT_PREFIX = /^(?:gpt-|o\d|chatgpt-)/;
const OPENAI_NON_TEXT =
  /embedding|tts|whisper|dall-e|image|audio|realtime|transcribe|moderation|computer-use|search-preview|gpt-live/;
const GEMINI_NON_TEXT = /embedding|aqa|imagen|veo|tts|image|live|native-audio|lyria|banana|transcribe|omni/;
/** Ollama and LM Studio list their embedding and speech models next to the chat ones. */
const ENDPOINT_NON_TEXT = /embed|rerank|whisper|tts/i;

/** The text-generation models in a provider's list response, in the provider's order. */
export function parseListModels(provider: ByokProviderId, json: unknown): ByokModelInfo[] {
  const root = asRecord(json);
  switch (provider) {
    case 'openai':
      return records(root?.data).flatMap((model) => {
        const id = str(model.id);
        return id && OPENAI_TEXT_PREFIX.test(id) && !OPENAI_NON_TEXT.test(id) ? [{ id }] : [];
      });
    case 'anthropic':
      return records(root?.data).flatMap((model) => {
        const id = str(model.id);
        if (!id?.startsWith('claude-') || model.lifecycle === 'retired') return [];
        const webSearch = asRecord(asRecord(asRecord(model.capabilities)?.server_tools)?.web_search)?.supported;
        return [
          modelInfo(id, str(model.display_name), typeof webSearch === 'boolean' ? webSearch : undefined, positive(model.max_input_tokens)),
        ];
      });
    case 'gemini':
      return records(root?.models).flatMap((model) => {
        const id = str(model.name)?.replace(/^models\//, '');
        const methods: unknown[] = Array.isArray(model.supportedGenerationMethods) ? model.supportedGenerationMethods : [];
        if (!id || !methods.includes('generateContent') || GEMINI_NON_TEXT.test(id)) return [];
        return [modelInfo(id, str(model.displayName), undefined, positive(model.inputTokenLimit))];
      });
    case 'openrouter':
      return records(root?.data).flatMap((model) => {
        const id = str(model.id);
        const output: unknown = asRecord(model.architecture)?.output_modalities;
        const endpoints: unknown = model.endpoints;
        if (!id || id.endsWith(':batch') || !Array.isArray(output) || !output.includes('text')) return [];
        // `:batch` variants list only /api/v1/batches.
        if (Array.isArray(endpoints) && !endpoints.includes('/api/v1/chat/completions')) return [];
        return [modelInfo(id, str(model.name), undefined, positive(model.context_length))];
      });
    case 'openai-compatible':
      // Whatever the server serves, in its order; none of it can search the web.
      return records(root?.data).flatMap((model) => {
        const id = str(model.id);
        return id && !ENDPOINT_NON_TEXT.test(id) ? [{ id, webSearch: false }] : [];
      });
  }
}

/**
 * Comment types a BYOK provider runs for an executor job: all but
 * `connections` (needs the vault, CLI only) and `chat` (interactive, never a job).
 */
export const BYOK_EXECUTOR_COMMENT_TYPES = [
  'summary',
  'factcheck',
  'critique',
  'keypoints',
  'sentiment',
  'translation',
  'translate-transcript',
  'glossary',
  'reformat',
  'custom',
  'research',
] as const;

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : undefined;
}

function records(value: unknown): JsonRecord[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    const record = asRecord(item);
    return record ? [record] : [];
  });
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

function positive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function modelInfo(
  id: string,
  label: string | undefined,
  webSearch: boolean | undefined,
  contextWindow: number | undefined,
): ByokModelInfo {
  return {
    id,
    ...(label ? { label } : {}),
    ...(webSearch === undefined ? {} : { webSearch }),
    ...(contextWindow ? { contextWindow } : {}),
  };
}
