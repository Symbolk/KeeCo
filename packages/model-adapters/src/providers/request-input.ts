import type { ModelGenerateRequest } from '@keeco/agent-protocol';
import {
  anthropicTools,
  joinedInstructions,
  openAiResponseTools,
  toAnthropicMessages,
  toOpenAiResponseItems
} from './transcript.js';
import { compileGenerationParameters } from './generation-parameters.js';
import { compileModelParameters } from './parameters.js';
import type { ResolvedProviderOptions } from './types.js';

/** Generation and preflight must render the same instructions, exchanges and tool schemas. */
export function responsesInput(
  request: ModelGenerateRequest,
  model: string
): Record<string, unknown> {
  const system = joinedInstructions(request.instructions);
  const input = toOpenAiResponseItems(request.transcript);
  if (system) input.unshift({ type: 'message', role: 'system', content: system });
  return {
    model,
    input,
    ...(request.tools.length ? { tools: openAiResponseTools(request.tools) } : {})
  };
}

export function anthropicInput(
  request: ModelGenerateRequest,
  model: string
): Record<string, unknown> {
  const system = joinedInstructions(request.instructions);
  return {
    model,
    messages: toAnthropicMessages(request.transcript),
    ...(system ? { system } : {}),
    ...(request.tools.length ? { tools: anthropicTools(request.tools) } : {})
  };
}

export function compileProviderRequest(input: {
  protocol: string;
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  options: ResolvedProviderOptions;
}): { url: string; headers: Record<string, string>; body: Record<string, unknown> } {
  const body = input.options.generationParameters
    ? compileGenerationParameters(input.protocol, input.options.generationParameters, input.body)
    : input.body;
  return input.options.parameters
    ? compileModelParameters({
        ...input.options.parameters,
        body,
        headers: input.headers,
        url: input.url
      })
    : { url: input.url, headers: input.headers, body };
}
