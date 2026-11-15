import type { ModelStreamDelta } from '@keeco/agent-protocol';
import {
  classifyAbort,
  ProviderHttpError,
  ProviderOutputLimitError,
  providerError
} from './errors.js';
import { postProvider } from './http.js';
import { iterateSse, parseJsonData } from './sse.js';
import type {
  AdapterGenerateRequest,
  ProviderTurn,
  ProviderUsage,
  ResolvedProviderOptions
} from './types.js';
import { asRecord, mergeUsage, usageFromUnknown, truncatedTurn } from './parse.js';
import { DEFAULT_MAX_TOKENS } from './types.js';
import { compileProviderRequest } from './request-input.js';
import { ModelCallBudgetError, validateModelCallBudget } from '@keeco/agent-protocol';
import { applyProviderRequestCompatibility } from './compatibility.js';

export async function completeProviderTurn(input: {
  protocol: string;
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  options: ResolvedProviderOptions;
  request: AdapterGenerateRequest;
  parseJson: (body: Record<string, unknown>, wireBody: Record<string, unknown>) => ProviderTurn;
  consumeSse?: (
    frames: AsyncIterable<{ event: string; data: string }>,
    onDelta?: (delta: ModelStreamDelta) => void,
    wireBody?: Record<string, unknown>,
    onMediaProgress?: () => void
  ) => Promise<ProviderTurn>;
}): Promise<ProviderTurn> {
  const wire = compileProviderRequest(input);
  // Every inference gets its own allowance. Usage accounting never subtracts
  // from this value; a separate explicit run/cost budget owns cumulative limits.
  wire.body = { ...wire.body };
  for (const key of ['max_tokens', 'max_completion_tokens', 'max_output_tokens'])
    delete wire.body[key];
  if (input.protocol === 'anthropic.messages') wire.body.max_tokens = input.body.max_tokens;
  if (wire.body.generationConfig && typeof wire.body.generationConfig === 'object') {
    wire.body.generationConfig = { ...wire.body.generationConfig };
    delete (wire.body.generationConfig as Record<string, unknown>).maxOutputTokens;
  }
  {
    if (input.request.callBudget) validateModelCallBudget(input.request.callBudget);
    const capacity =
      input.options.modelOutputCapacity ??
      (input.protocol === 'anthropic.messages' ? (input.body.max_tokens as number) : undefined) ??
      DEFAULT_MAX_TOKENS;
    if (!Number.isSafeInteger(capacity) || capacity <= 0)
      throw new ProviderHttpError('provider_invalid_response', 0, 'Invalid model output capacity.');
    const limit = Math.min(
      capacity,
      input.request.callBudget?.maxOutputTokens ?? input.options.requestedOutputTokens ?? capacity
    );
    if (!Number.isSafeInteger(limit) || limit <= 0)
      throw new ProviderHttpError(
        'provider_invalid_response',
        0,
        'Invalid request output allowance.'
      );
    if (input.protocol === 'openai.chat' || input.protocol === 'ark.chat')
      wire.body.max_tokens = limit;
    else if (input.protocol === 'openai.responses') wire.body.max_output_tokens = limit;
    else if (input.protocol === 'anthropic.messages') wire.body.max_tokens = limit;
    else if (input.protocol === 'gemini.generate_content')
      wire.body.generationConfig = {
        ...(wire.body.generationConfig as Record<string, unknown> | undefined),
        maxOutputTokens: limit
      };
    else if (input.request.callBudget)
      throw new ModelCallBudgetError('model_call_budget_protocol_unsupported');
  }
  wire.body = applyProviderRequestCompatibility(
    { ...input.options, protocol: input.protocol },
    wire.body
  );
  const post = () =>
    postProvider({
      ...(input.options.dispatch ? { dispatch: input.options.dispatch } : {}),
      protocol: input.protocol,
      ...(input.protocol === 'gemini.generate_content' && input.request.stream
        ? { operation: 'stream' }
        : {}),
      inference: true,
      url: wire.url,
      headers: wire.headers,
      body: wire.body,
      timeoutMs: input.options.timeoutMs,
      maxResponseBytes: input.options.maxResponseBytes,
      request: input.request
    });
  let posted: Awaited<ReturnType<typeof post>>;
  try {
    posted = await post();
  } catch (error) {
    // Only a structured pre-inference max_tokens rejection permits one retry.
    // Never infer a limit from arbitrary errors, increase an allowance, replay
    // an interrupted stream, or skip per-transmission authorization/accounting.
    if (
      input.options.dispatch ||
      !(error instanceof ProviderOutputLimitError) ||
      !['openai.chat', 'ark.chat', 'anthropic.messages'].includes(input.protocol) ||
      typeof wire.body.max_tokens !== 'number' ||
      error.maximum >= wire.body.max_tokens
    )
      throw error;
    wire.body = { ...wire.body, max_tokens: error.maximum };
    posted = await post();
  }
  if (posted.kind === 'json') {
    try {
      return input.parseJson(posted.body, wire.body);
    } catch (error) {
      const partial = input.request.acceptTruncatedOutput ? truncatedTurn(error) : undefined;
      if (partial) return partial;
      throw error;
    }
  }
  if (!input.consumeSse) {
    posted.done();
    throw new ProviderHttpError(
      'provider_invalid_response',
      200,
      'model provider returned a stream for a non-streaming request'
    );
  }
  let seenUsage: ProviderUsage | undefined;
  try {
    const frames = annotateUsage(
      iterateSse(
        posted.response,
        input.options.maxResponseBytes,
        input.options.timeoutMs,
        input.request.signal
      ),
      (usage) => {
        seenUsage = mergeUsage(seenUsage, usage);
      },
      input.protocol
    );
    return await input.consumeSse(
      frames,
      (delta) => {
        if (
          delta.text ||
          delta.reasoning ||
          delta.reasoningSummary ||
          delta.toolCall?.arguments ||
          delta.toolCall?.name ||
          delta.toolCall?.id
        )
          posted.touch();
        if (
          delta.toolCallComplete &&
          (!posted.liveToolDeclarations ||
            !input.request.streamToolDeclarations ||
            input.request.callBudget ||
            input.request.signal?.aborted)
        )
          return;
        input.request.onDelta?.(delta);
      },
      wire.body,
      posted.touch
    );
  } catch (error) {
    const partial = input.request.acceptTruncatedOutput ? truncatedTurn(error) : undefined;
    if (partial) return partial;
    if (error instanceof ProviderHttpError) {
      if (error.code === 'provider_cancelled' || error.code === 'provider_timeout')
        throw providerError(error.code, error.status, error.message, error.usage ?? seenUsage);
      throw error;
    }
    throw classifyAbort(input.request.signal, input.options.timeoutMs);
  } finally {
    posted.done();
  }
}

async function* annotateUsage(
  frames: AsyncIterable<{ event: string; data: string }>,
  observe: (usage: ProviderUsage) => void,
  protocol: string
): AsyncGenerator<{ event: string; data: string }> {
  for await (const frame of frames) {
    // Usage/keepalive/malformed frames are not generation progress. Text and
    // tool deltas refresh the deadline above; media adapters explicitly report
    // accepted media chunks through onMediaProgress.
    const parsed = parseJsonData(frame.data);
    const usage = parsed ? extractLooseUsage(parsed, protocol) : undefined;
    if (usage) observe(usage);
    yield frame;
  }
}

function extractLooseUsage(
  record: Record<string, unknown>,
  protocol: string
): ProviderUsage | undefined {
  return usageFromUnknown(
    record['usageMetadata'] ??
      record['usage'] ??
      asRecord(record['message'])?.['usage'] ??
      asRecord(record['response'])?.['usage'],
    protocol === 'anthropic.messages'
      ? 'anthropic'
      : protocol === 'gemini.generate_content'
        ? 'gemini'
        : 'openai'
  );
}
