/**
 * One provider, one key, the host's transport: validate, list models,
 * generate (streamed or not), and deep research (OpenAI, Anthropic, Gemini). Every
 * failure is a ByokError; nothing here stores the key or puts it in a URL.
 */
import type { ByokAdapter, AdapterContext } from './adapter-shared';
import type { ByokMessage } from './chat';
import type { ByokModelInfo, ByokProviderId } from './providers';
import type { ByokTransport } from './transport';
import { anthropicAdapter } from './adapter-anthropic';
import { geminiAdapter } from './adapter-gemini';
import { openaiAdapter } from './adapter-openai';
import { openaiCompatibleAdapter, openrouterAdapter } from './adapter-openrouter';
import { asRecord, readJson, send } from './adapter-shared';
import { ByokError } from './errors';
import {
  BYOK_PROVIDERS,
  endpointBase,
  listModelsRequest,
  parseByokEndpoint,
  parseListModels,
  validateKeyRequest,
} from './providers';

export interface ByokGenerateRequest {
  model: string;
  /** Instructions (cacheable: keep them stable across a conversation). */
  system: string;
  /** The untrusted article block (`buildArticleContext`), placed where the provider can cache it. */
  context?: string | undefined;
  /** Oldest first, starting and ending with a user turn (`buildChatMessages`). */
  messages: readonly ByokMessage[];
  /**
   * Budget for the visible answer. Adapters add room for reasoning tokens,
   * which every provider counts toward its output cap.
   */
  maxOutputTokens: number;
  /** Sent to OpenRouter only: OpenAI's and Claude's current models reject it, Gemini 3.6+ ignores it. */
  temperature?: number | undefined;
  /** Research and fact checks: the provider's own web search (and fetch, where it has one). */
  webSearch?: boolean | undefined;
  /** Ask for server-sent events; `onDelta` then sees text as it arrives. */
  stream?: boolean | undefined;
  signal?: AbortSignal | undefined;
}

export type ByokRunStatus = { phase: 'requesting' | 'searching' | 'generating' };

export interface ByokGenerateHandlers {
  /** Streamed text, for display. The result's `text` is authoritative. */
  onDelta?(text: string): void;
  onStatus?(status: ByokRunStatus): void;
}

export interface ByokCitation {
  url: string;
  title?: string;
}

export interface ByokGenerateResult {
  /** Never empty: an empty answer is a ByokError. */
  text: string;
  /** The model id the provider reports, which may differ from the one requested. */
  model: string;
  /** As reported: input includes cached tokens, output includes reasoning tokens. */
  usage: { inputTokens?: number; outputTokens?: number; cachedInputTokens?: number; webSearchCalls?: number };
  citations: ByokCitation[];
  finishReason: 'stop' | 'length' | 'content_filter' | 'other';
}

export interface ByokDeepResearchRequest {
  /** OpenAI, Anthropic: a listed model (catalog `deepResearch`); Gemini: the Deep Research agent id. */
  model: string;
  system: string;
  context?: string | undefined;
  /** `buildResearchPrompt({ depth: 'deep' })` user turn. */
  prompt: string;
  signal?: AbortSignal | undefined;
}

/** JSON-safe: persist it to resume polling after a restart. */
export interface ByokDeepResearchHandle {
  provider: 'openai' | 'anthropic' | 'gemini';
  id: string;
  model: string;
  /** Epoch ms. */
  startedAt: number;
  /** Anthropic: what a paused turn needs to go on in a new batch — the request, and the batches before `id`. */
  resume?: { system: string; context?: string; prompt: string; previous: string[] };
}

/**
 * When to cancel a job that a poll has just reported as still running: an hour
 * is Gemini's own limit, a day is when an Anthropic batch expires. Never a
 * reason to drop a job without polling it: one that finished while the app was
 * closed is still waiting at the provider.
 */
export const DEEP_RESEARCH_MAX_MS: Readonly<Record<ByokDeepResearchHandle['provider'], number>> = {
  openai: 60 * 60_000,
  anthropic: 24 * 60 * 60_000,
  gemini: 60 * 60_000,
};

/** A persisted handle read back, or null when it is not one. */
export function parseDeepResearchHandle(value: unknown): ByokDeepResearchHandle | null {
  const raw = asRecord(value);
  const provider = (['openai', 'anthropic', 'gemini'] as const).find((id) => id === raw?.provider);
  if (!raw || !provider || typeof raw.id !== 'string' || typeof raw.model !== 'string' || typeof raw.startedAt !== 'number') {
    return null;
  }
  const resume = asRecord(raw.resume);
  return {
    provider,
    id: raw.id,
    model: raw.model,
    startedAt: raw.startedAt,
    ...(resume && typeof resume.system === 'string' && typeof resume.prompt === 'string' && Array.isArray(resume.previous)
      ? {
          resume: {
            system: resume.system,
            ...(typeof resume.context === 'string' ? { context: resume.context } : {}),
            prompt: resume.prompt,
            previous: resume.previous.filter((id): id is string => typeof id === 'string'),
          },
        }
      : {}),
  };
}

export type ByokDeepResearchState =
  /** `handle`: the job goes on under a new id. Persist this one in place of the handle that was polled. */
  | { status: 'queued' | 'running'; handle?: ByokDeepResearchHandle }
  | { status: 'completed'; result: ByokGenerateResult }
  | { status: 'failed'; error: ByokError }
  | { status: 'cancelled'; error: ByokError };

export type ByokValidateResult =
  | { ok: true; models: ByokModelInfo[]; freeTier?: boolean }
  | { ok: false; error: ByokError };

export interface ByokClient {
  readonly provider: ByokProviderId;
  /** A free call; never throws. OpenRouter also reports whether the key is on the free tier. */
  validateKey(): Promise<ByokValidateResult>;
  listModels(): Promise<ByokModelInfo[]>;
  generate(req: ByokGenerateRequest, handlers?: ByokGenerateHandlers): Promise<ByokGenerateResult>;
  /** OpenAI, Anthropic and Gemini only (a background job on the provider). */
  startDeepResearch(req: ByokDeepResearchRequest): Promise<ByokDeepResearchHandle>;
  /**
   * Rejects with a ByokError when the poll request itself fails (keep polling
   * when `byokErrorToJobErrorCode(code).retryable`); resolves `failed` when
   * the provider reports the job failed.
   */
  pollDeepResearch(handle: ByokDeepResearchHandle): Promise<ByokDeepResearchState>;
  cancelDeepResearch(handle: ByokDeepResearchHandle): Promise<void>;
}

const ADAPTERS: Readonly<Record<ByokProviderId, ByokAdapter>> = {
  openai: openaiAdapter,
  anthropic: anthropicAdapter,
  gemini: geminiAdapter,
  openrouter: openrouterAdapter,
  'openai-compatible': openaiCompatibleAdapter,
};

/**
 * `apiKey` is what the host stored for the provider: a key, or for a user
 * endpoint the `encodeByokEndpoint` value (address + optional key).
 */
export function createByokClient(options: {
  provider: ByokProviderId;
  apiKey: string;
  transport: ByokTransport;
}): ByokClient {
  const { provider } = options;
  const spec = BYOK_PROVIDERS[provider];
  const endpoint = spec.userEndpoint ? parseByokEndpoint(options.apiKey) : null;
  const ctx: AdapterContext = {
    provider,
    apiKey: endpoint ? endpoint.apiKey : spec.userEndpoint ? '' : options.apiKey.trim(),
    baseUrl: endpointBase(provider, endpoint?.baseUrl),
    transport: options.transport,
  };
  const adapter = ADAPTERS[provider];
  const label = spec.label;
  /** No key, or a user endpoint without a readable address. */
  const missing = () =>
    spec.userEndpoint
      ? !endpoint && new ByokError('invalid_key', `Enter the address of your ${label} server.`, { provider })
      : !ctx.apiKey && new ByokError('invalid_key', `Enter a ${label} API key.`, { provider });
  const scrub = (error: unknown) => scrubKey(error, ctx.apiKey);
  const guard = async <T>(work: () => Promise<T>): Promise<T> => {
    const absent = missing();
    if (absent) throw absent;
    try {
      return await work();
    } catch (error) {
      throw scrub(error);
    }
  };
  const deepResearch = (handle?: ByokDeepResearchHandle) => {
    if (!adapter.deepResearch || (handle && handle.provider !== provider)) {
      throw new ByokError('unknown', `${label} has no deep research.`, { provider });
    }
    return adapter.deepResearch;
  };
  const listModels = async () =>
    parseListModels(provider, await readJson(ctx, await send(ctx, listModelsRequest(provider, ctx.apiKey, ctx.baseUrl))));

  return {
    provider,
    async validateKey() {
      const absent = missing();
      if (absent) return { ok: false, error: absent };
      try {
        const json = await readJson(ctx, await send(ctx, validateKeyRequest(provider, ctx.apiKey, ctx.baseUrl)));
        if (provider !== 'openrouter') return { ok: true, models: parseListModels(provider, json) };
        // OpenRouter validates on /key, which reports the tier but no models.
        const freeTier = asRecord(asRecord(json)?.data)?.is_free_tier;
        return { ok: true, models: await listModels(), ...(typeof freeTier === 'boolean' ? { freeTier } : {}) };
      } catch (error) {
        const scrubbed = scrub(error);
        if (scrubbed instanceof ByokError) return { ok: false, error: scrubbed };
        throw scrubbed;
      }
    },
    listModels: () => guard(listModels),
    generate: (req, handlers = {}) =>
      guard(() => {
        handlers.onStatus?.({ phase: 'requesting' });
        return adapter.generate(ctx, req, handlers);
      }),
    startDeepResearch: (req) => guard(() => deepResearch().start(ctx, req)),
    pollDeepResearch: (handle) =>
      guard(async () => {
        const state = await deepResearch(handle).poll(ctx, handle);
        return 'error' in state ? { ...state, error: scrub(state.error) as ByokError } : state;
      }),
    cancelDeepResearch: (handle) => guard(() => deepResearch(handle).cancel(ctx, handle)),
  };
}

/**
 * Pattern redaction covers the fixed providers' key formats; this also removes
 * the exact key in case a provider echoes one in a format nobody anticipated.
 */
function scrubKey(error: unknown, apiKey: string): unknown {
  if (!(error instanceof ByokError) || apiKey.length < 8 || !error.message.includes(apiKey)) return error;
  return new ByokError(error.code, error.message.split(apiKey).join('[redacted]'), {
    provider: error.provider,
    status: error.status,
    retryAfterSeconds: error.retryAfterSeconds,
    hint: error.hint,
  });
}
