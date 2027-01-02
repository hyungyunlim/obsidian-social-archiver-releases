/**
 * Anthropic Messages API, `POST /v1/messages` (docs checked 2026-11-04).
 * Never `temperature`: Claude 4.7+ answer a non-default value with a 400.
 * The article context is its own system block with `cache_control`, so a
 * chat re-reads it from the cache (silently uncached below the model's
 * minimum, 512 tokens on the 5.x models). Web search and fetch are the basic
 * tool versions, the ones every Claude model, platform and ZDR setting accepts.
 * A server-tool turn that pauses (`stop_reason: 'pause_turn'`) is resent with
 * the paused content, at most 3 times.
 * Deep research (Message Batches, docs checked 2027-01-02): the Messages API
 * has no background mode, so the run is a batch of one request, at half the
 * token price. `POST /v1/messages/batches`, polled `GET …/{id}`, read from
 * `GET …/{id}/results`, cancelled `POST …/{id}/cancel`. Most end within an
 * hour; after 24 the batch expires. Results stay for 29 days. These endpoints
 * answer no CORS preflight, so a webview host must send them another way.
 */
import type { ByokDeepResearchHandle, ByokGenerateRequest, ByokGenerateResult } from './client';
import type { ByokProviderId } from './providers';
import type { ByokHttpResponse } from './transport';
import {
  type AdapterContext,
  type ByokAdapter,
  type JsonRecord,
  asRecord,
  citationCollector,
  finishResult,
  frameJson,
  num,
  outputTokenLimit,
  readJson,
  records,
  request,
  send,
  str,
  streamReporter,
  usageOf,
} from './adapter-shared';
import { ByokError, normalizeProviderError } from './errors';
import { readSseFrames } from './sse';

const MAX_CONTINUATIONS = 3;
const WEB_TOOLS = [
  { type: 'web_search_20250305', name: 'web_search', max_uses: 5 },
  { type: 'web_fetch_20250910', name: 'web_fetch', max_uses: 5 },
];
/**
 * ponytail: fixed ceilings that bound one run's bill (15 searches are $0.15,
 * and every page read is input again on each later step); tune with real runs.
 */
const DEEP_WEB_TOOLS = [
  { type: 'web_search_20250305', name: 'web_search', max_uses: 15 },
  { type: 'web_fetch_20250910', name: 'web_fetch', max_uses: 10, max_content_tokens: 20_000 },
];
/** Report and progress text; outputTokenLimit adds the room for thinking. */
const DEEP_MAX_OUTPUT_TOKENS = 16_000;

type Reporter = ReturnType<typeof streamReporter>;

/**
 * The article goes in `system`, except with the web on: web_fetch opens only
 * addresses it has seen in a user message, a search result or a fetched page,
 * so the links of a post that is only in `system` are refused
 * (`url_not_in_prior_context`). It then opens the first user turn.
 */
function requestBody(req: ByokGenerateRequest, paused: readonly JsonRecord[]) {
  const article = req.context ? [{ type: 'text', text: req.context, cache_control: { type: 'ephemeral' } }] : [];
  const inTurn = req.webSearch ? article : [];
  const system = [...(req.system ? [{ type: 'text', text: req.system }] : []), ...(req.webSearch ? [] : article)];
  return {
    model: req.model,
    max_tokens: outputTokenLimit(req),
    ...(system.length > 0 ? { system } : {}),
    messages: [
      ...req.messages.map(({ role, content }, index) => ({
        role,
        content: index === 0 && inTurn.length > 0 ? [...inTurn, { type: 'text', text: content }] : content,
      })),
      // Every paused response goes back unchanged, in order (thinking signatures, encrypted search results).
      ...(paused.length > 0 ? [{ role: 'assistant', content: paused }] : []),
    ],
    ...(req.stream ? { stream: true } : {}),
    ...(req.webSearch ? { tools: WEB_TOOLS } : {}),
  };
}

export const anthropicAdapter: ByokAdapter = {
  async generate(ctx, req, handlers) {
    const report = streamReporter(handlers);
    const text = textJoiner(report);
    const turn: JsonRecord[] = [];
    do {
      const res = await send(ctx, request(ctx, 'POST', '/messages', requestBody(req, turnContent(turn)), req));
      turn.push(req.stream ? await readMessageStream(ctx, res, req.signal, report, text) : asRecord(await readJson(ctx, res)) ?? {});
    } while (isPaused(turn) && turn.length <= MAX_CONTINUATIONS);
    return turnResult(ctx.provider, req.model, turn);
  },

  deepResearch: {
    async start(ctx, req) {
      const resume = {
        system: req.system,
        ...(req.context ? { context: req.context } : {}),
        prompt: req.prompt,
        previous: [],
      };
      const id = await startBatch(ctx, req.model, resume, [], req.signal);
      return { provider: 'anthropic', id, model: req.model, startedAt: Date.now(), resume };
    },

    async poll(ctx, handle) {
      const batch = asRecord(await readJson(ctx, await send(ctx, request(ctx, 'GET', batchPath(handle.id)))));
      if (batch?.processing_status !== 'ended') return { status: 'running' };
      const { resume } = handle;
      const turn: JsonRecord[] = [];
      for (const id of [...(resume?.previous ?? []), handle.id]) {
        const outcome = await batchOutcome(ctx, id);
        if (outcome instanceof ByokError) return { status: outcome.code === 'cancelled' ? 'cancelled' : 'failed', error: outcome };
        turn.push(outcome);
      }
      if (resume && isPaused(turn) && turn.length <= MAX_CONTINUATIONS) {
        const id = await startBatch(ctx, handle.model, resume, turnContent(turn));
        return { status: 'running', handle: { ...handle, id, resume: { ...resume, previous: [...resume.previous, handle.id] } } };
      }
      try {
        return { status: 'completed', result: turnResult(ctx.provider, handle.model, turn) };
      } catch (error) {
        if (error instanceof ByokError) return { status: 'failed', error };
        throw error;
      }
    },

    async cancel(ctx, handle) {
      await send(ctx, request(ctx, 'POST', `${batchPath(handle.id)}/cancel`));
    },
  },
};

const batchPath = (id: string) => `/messages/batches/${encodeURIComponent(id)}`;

/** A batch of one Messages request → its id. A paused turn goes on in a new batch that carries its content. */
async function startBatch(
  ctx: AdapterContext,
  model: string,
  resume: NonNullable<ByokDeepResearchHandle['resume']>,
  paused: readonly JsonRecord[],
  signal?: AbortSignal,
): Promise<string> {
  const params = {
    ...requestBody(
      {
        model,
        system: resume.system,
        context: resume.context,
        messages: [{ role: 'user', content: resume.prompt }],
        maxOutputTokens: DEEP_MAX_OUTPUT_TOKENS,
        webSearch: true,
      },
      paused,
    ),
    tools: DEEP_WEB_TOOLS,
  };
  const body = { requests: [{ custom_id: 'research', params }] };
  const batch = asRecord(await readJson(ctx, await send(ctx, request(ctx, 'POST', '/messages/batches', body, { signal }))));
  const id = str(batch?.id);
  if (!id) throw new ByokError('unknown', 'Anthropic did not return a batch id.', { provider: ctx.provider });
  return id;
}

/** An ended batch's Message, or why it has none. One request, so the `.jsonl` results are one JSON line. */
async function batchOutcome(ctx: AdapterContext, id: string): Promise<JsonRecord | ByokError> {
  const { provider } = ctx;
  const line = asRecord(await readJson(ctx, await send(ctx, request(ctx, 'GET', `${batchPath(id)}/results`))));
  const result = asRecord(line?.result);
  switch (result?.type) {
    case 'succeeded':
      return asRecord(result.message) ?? {};
    case 'errored':
      return normalizeProviderError(provider, 200, JSON.stringify(result.error ?? {}));
    case 'canceled':
      return new ByokError('cancelled', 'The research was cancelled.', { provider });
    case 'expired':
      return new ByokError('provider_unavailable', 'Anthropic did not get to the research within 24 hours.', { provider });
    default:
      return new ByokError('unknown', 'Anthropic sent an answer this app cannot read.', { provider });
  }
}

/** A turn is every response to one user message: one, or several when it paused. */
function isPaused(turn: readonly JsonRecord[]): boolean {
  return turn[turn.length - 1]?.stop_reason === 'pause_turn';
}

function turnContent(turn: readonly JsonRecord[]): JsonRecord[] {
  return turn.flatMap((message) => records(message.content));
}

function turnResult(provider: ByokProviderId, requestedModel: string, turn: readonly JsonRecord[]): ByokGenerateResult {
  const content = turnContent(turn);
  const usage = { input: 0, output: 0, cached: 0, searches: 0 };
  let model = requestedModel;
  for (const message of turn) {
    const counts = asRecord(message.usage);
    const cacheRead = num(counts?.cache_read_input_tokens) ?? 0;
    usage.input += (num(counts?.input_tokens) ?? 0) + (num(counts?.cache_creation_input_tokens) ?? 0) + cacheRead;
    usage.output += num(counts?.output_tokens) ?? 0;
    usage.cached += cacheRead;
    usage.searches += num(asRecord(counts?.server_tool_use)?.web_search_requests) ?? 0;
    model = str(message.model) ?? model;
  }
  const stopReason = str(turn[turn.length - 1]?.stop_reason);
  const citations = citationCollector();
  for (const block of content) {
    for (const citation of records(block.citations)) {
      if (citation.type === 'web_search_result_location') citations.add(citation.url, citation.title);
    }
  }
  return finishResult(provider, {
    text: joinText(content),
    model,
    usage: usageOf({
      inputTokens: usage.input,
      outputTokens: usage.output,
      cachedInputTokens: usage.cached,
      webSearchCalls: usage.searches || undefined,
    }),
    citations: citations.list(),
    finishReason:
      stopReason === 'end_turn' || stopReason === 'stop_sequence'
        ? 'stop'
        : stopReason === 'max_tokens' || stopReason === 'model_context_window_exceeded'
          ? 'length'
          : stopReason === 'refusal'
            ? 'content_filter'
            : 'other',
  });
}

/**
 * Text blocks in order. Blocks that follow each other are one passage (Claude
 * splits text at citations); text resumed after a tool call or thinking starts
 * a new paragraph.
 */
function joinText(content: readonly JsonRecord[]): string {
  let out = '';
  let gap = false;
  for (const block of content) {
    if (block.type !== 'text') {
      gap = true;
      continue;
    }
    const text = str(block.text);
    if (!text) continue;
    out += out && gap ? `\n\n${text}` : text;
    gap = false;
  }
  return out;
}

/** joinText for streamed deltas, so the streamed text matches the result. */
function textJoiner(report: Reporter): { block(isText: boolean): void; delta(text: string): void } {
  let emitted = false;
  let gap = false;
  return {
    block(isText) {
      if (!isText) gap = true;
    },
    delta(text) {
      if (!text) return;
      report.text(emitted && gap ? `\n\n${text}` : text);
      emitted = true;
      gap = false;
    },
  };
}

/** One streamed response rebuilt as the Message the non-streamed call returns. */
async function readMessageStream(
  ctx: AdapterContext,
  res: ByokHttpResponse,
  signal: AbortSignal | undefined,
  report: Reporter,
  text: ReturnType<typeof textJoiner>,
): Promise<JsonRecord> {
  let message: JsonRecord = {};
  const blocks: JsonRecord[] = [];
  const partialJson = new Map<number, string>();
  await readSseFrames(
    ctx.provider,
    res,
    (frame) => {
      const event = frameJson(frame);
      const index = num(event?.index) ?? -1;
      switch (event?.type) {
        case 'message_start':
          message = { ...asRecord(event.message) };
          return;
        case 'content_block_start': {
          const block = { ...asRecord(event.content_block) };
          blocks[index] = block;
          text.block(block.type === 'text');
          if (block.type === 'server_tool_use') report.searching();
          return;
        }
        case 'content_block_delta':
          applyDelta(blocks[index], asRecord(event.delta), (json) => partialJson.set(index, (partialJson.get(index) ?? '') + json), text);
          return;
        case 'content_block_stop': {
          const json = partialJson.get(index);
          const block = blocks[index];
          if (json !== undefined && block) block.input = parseJson(json);
          return;
        }
        case 'message_delta': {
          const delta = asRecord(event.delta);
          if (delta && 'stop_reason' in delta) message.stop_reason = delta.stop_reason;
          // Counts in message_delta are cumulative.
          message.usage = { ...asRecord(message.usage), ...asRecord(event.usage) };
          return;
        }
        case 'error':
          throw normalizeProviderError(ctx.provider, 200, frame.data);
      }
    },
    signal,
  );
  return { ...message, content: blocks.filter(Boolean) };
}

function applyDelta(
  block: JsonRecord | undefined,
  delta: JsonRecord | undefined,
  addJson: (json: string) => void,
  text: ReturnType<typeof textJoiner>,
): void {
  if (!block || !delta) return;
  switch (delta.type) {
    case 'text_delta': {
      const piece = str(delta.text) ?? '';
      block.text = `${str(block.text) ?? ''}${piece}`;
      text.delta(piece);
      return;
    }
    case 'citations_delta':
      block.citations = [...(Array.isArray(block.citations) ? block.citations : []), delta.citation];
      return;
    case 'input_json_delta':
      addJson(str(delta.partial_json) ?? '');
      return;
    case 'thinking_delta':
      block.thinking = `${str(block.thinking) ?? ''}${str(delta.thinking) ?? ''}`;
      return;
    case 'signature_delta':
      block.signature = delta.signature;
      return;
  }
}

function parseJson(json: string): unknown {
  try {
    return json ? JSON.parse(json) : {};
  } catch {
    return {};
  }
}
