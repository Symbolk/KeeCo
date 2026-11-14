import { materializeModelInput } from './content.js';
import type { ContextTokenCount, ModelGenerateRequest } from '@keeco/agent-protocol';
import { postProvider, versionedBase } from './http.js';
import { anthropicInput, compileProviderRequest, responsesInput } from './request-input.js';
import { resolveProviderOptions, type ResolvedModelBinding } from './types.js';

export function supportsProviderInputCount(protocol: string): boolean {
  return protocol === 'openai.responses' || protocol === 'anthropic.messages';
}

/** Not a generation failure: counting must never trigger automatic generation retries. */
export class ProviderInputCountError extends Error {
  readonly code = 'model_input_count_failed';
  constructor() {
    super('model_input_count_failed');
  }
}

/** Host must authorize this extra transmission to the already selected provider first. */
export async function countProviderInput(
  binding: ResolvedModelBinding,
  request: ModelGenerateRequest
): Promise<ContextTokenCount> {
  if (!supportsProviderInputCount(binding.protocol)) throw new ProviderInputCountError();
  const rendered = await materializeModelInput(request);
  const anthropic = binding.protocol === 'anthropic.messages';
  const options = resolveProviderOptions(binding);
  const path = anthropic ? '/messages/count_tokens' : '/responses/input_tokens';
  const wire = compileProviderRequest({
    protocol: binding.protocol,
    url: `${versionedBase(binding.baseUrl)}${path}`,
    headers: anthropic
      ? { 'x-api-key': binding.apiKey, 'anthropic-version': '2023-06-01' }
      : { authorization: `Bearer ${binding.apiKey}` },
    body: anthropic
      ? anthropicInput(rendered, binding.model)
      : responsesInput(rendered, binding.model),
    options
  });
  // Sampling and service tier do not describe the input and the count API does not accept them.
  for (const key of ['temperature', 'top_p', 'top_k', 'service_tier']) delete wire.body[key];
  try {
    const response = await postProvider({
      ...(options.dispatch ? { dispatch: options.dispatch } : {}),
      protocol: binding.protocol,
      operation: 'count_tokens',
      ...wire,
      timeoutMs: options.timeoutMs,
      maxResponseBytes: 65536,
      request: { ...request, stream: false }
    });
    if (response.kind !== 'json') throw new ProviderInputCountError();
    const count = response.body['input_tokens'];
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0)
      throw new ProviderInputCountError();
    return {
      method: `${binding.protocol}/input-tokens`,
      version: 'provider-count-v1',
      scope: 'provider-input',
      precision: anthropic ? 'estimate' : 'bounded',
      lowerBound: count,
      upperBound: count
    };
  } catch {
    request.signal?.throwIfAborted();
    throw new ProviderInputCountError();
  }
}
