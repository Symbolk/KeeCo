import type { ModelStreamDelta } from '../model.js';
import { classifyAbort, ProviderHttpError, providerError } from './errors.js';
import { postProvider } from './http.js';
import { iterateSse, parseJsonData } from './sse.js';
import type {
  AdapterGenerateRequest,
  ProviderTurn,
  ProviderUsage,
  ResolvedProviderOptions
} from './types.js';
import { mergeUsage } from './parse.js';
import { compileModelParameters } from './parameters.js';
import { compileGenerationParameters } from './generation-parameters.js';

export async function completeProviderTurn(input: {
  protocol: string;
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  options: ResolvedProviderOptions;
  request: AdapterGenerateRequest;
  parseJson: (body: Record<string, unknown>) => ProviderTurn;
  consumeSse?: (
    frames: AsyncIterable<{ event: string; data: string }>,
    onDelta?: (delta: ModelStreamDelta) => void
  ) => Promise<ProviderTurn>;
}): Promise<ProviderTurn> {
  const body = input.options.generationParameters
    ? compileGenerationParameters(input.protocol, input.options.generationParameters, input.body)
    : input.body;
  const wire = input.options.parameters
    ? compileModelParameters({
        ...input.options.parameters,
        body,
        headers: input.headers,
        url: input.url
      })
    : { ...input, body };
  // Length is owned by the provider, never by application defaults, graph
  // settings or catalog parameter mappings. Anthropic requires max_tokens;
  // its adapter supplies the capacity advertised by the provider itself.
  wire.body = { ...wire.body };
  for (const key of ['max_tokens', 'max_completion_tokens', 'max_output_tokens'])
    delete wire.body[key];
  if (input.protocol === 'anthropic.messages') wire.body.max_tokens = input.body.max_tokens;
  if (wire.body.generationConfig && typeof wire.body.generationConfig === 'object') {
    wire.body.generationConfig = { ...wire.body.generationConfig };
    delete (wire.body.generationConfig as Record<string, unknown>).maxOutputTokens;
  }
  const posted = await postProvider({
    url: wire.url,
    headers: wire.headers,
    body: wire.body,
    timeoutMs: input.options.timeoutMs,
    maxResponseBytes: input.options.maxResponseBytes,
    request: input.request
  });
  if (posted.kind === 'json') return input.parseJson(posted.body);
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
      }
    );
    return await input.consumeSse(frames, (delta) => {
      if (
        delta.text ||
        delta.reasoning ||
        delta.toolCall?.arguments ||
        delta.toolCall?.name ||
        delta.toolCall?.id
      )
        posted.touch();
      input.request.onDelta?.(delta);
    });
  } catch (error) {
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
  observe: (usage: ProviderUsage) => void
): AsyncGenerator<{ event: string; data: string }> {
  for await (const frame of frames) {
    const parsed = parseJsonData(frame.data);
    const usage = parsed ? extractLooseUsage(parsed) : undefined;
    if (usage) observe(usage);
    yield frame;
  }
}

function extractLooseUsage(record: Record<string, unknown>): ProviderUsage | undefined {
  const direct = record['usage'];
  const nested =
    record['usageMetadata'] ??
    (direct && typeof direct === 'object' && !Array.isArray(direct)
      ? direct
      : record['message'] &&
          typeof record['message'] === 'object' &&
          !Array.isArray(record['message'])
        ? (record['message'] as Record<string, unknown>)['usage']
        : undefined);
  const source = nested && typeof nested === 'object' && !Array.isArray(nested) ? nested : direct;
  if (!source || typeof source !== 'object' || Array.isArray(source)) return undefined;
  const values = source as Record<string, unknown>;
  const promptTokens =
    num(values['prompt_tokens']) || num(values['input_tokens']) || num(values['promptTokenCount']);
  const completionTokens =
    num(values['completion_tokens']) ||
    num(values['output_tokens']) ||
    num(values['candidatesTokenCount']);
  const totalTokens = num(values['total_tokens']) || num(values['totalTokenCount']);
  if (!promptTokens && !completionTokens && !totalTokens) return undefined;
  return {
    promptTokens,
    completionTokens,
    totalTokens: totalTokens || promptTokens + completionTokens
  };
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}
