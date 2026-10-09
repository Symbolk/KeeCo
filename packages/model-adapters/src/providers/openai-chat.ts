import type { ModelClient } from '@keeco/agent-protocol';
import { completeProviderTurn } from './complete.js';
import { ProviderHttpError } from './errors.js';
import { versionedBase } from './http.js';
import { asArray, asRecord, classifyFinishReason, settleTurn, usageFromUnknown } from './parse.js';
import { parseJsonData } from './sse.js';
import {
  joinedInstructions,
  openAiToolNameRestorer,
  openAiTools,
  toOpenAiMessages
} from './transcript.js';
import type {
  AdapterGenerateRequest,
  ProviderModelOptions,
  ProviderTurn,
  ResolvedProviderOptions
} from './types.js';
import { resolveProviderOptions } from './types.js';

function parseOpenAiResponse(
  body: Record<string, unknown>,
  restoreToolName: (wireName: string) => string = (name) => name
): ProviderTurn {
  const choices = asArray(body['choices']);
  const choice = asRecord(choices?.[0]);
  const message = asRecord(choice?.['message']);
  if (!message)
    throw new ProviderHttpError(
      'provider_invalid_response',
      200,
      'model provider response carried no message'
    );
  const content = message['content'];
  const reasoning = message['reasoning_content'];
  const rawCalls = asArray(message['tool_calls']) ?? [];
  const toolCalls = rawCalls.flatMap((raw) => {
    const call = asRecord(raw);
    const fn = asRecord(call?.['function']);
    if (!call || typeof call['id'] !== 'string' || typeof fn?.['name'] !== 'string') return [];
    return [
      {
        id: call['id'] as string,
        name: restoreToolName(fn['name'] as string),
        arguments: typeof fn['arguments'] === 'string' ? fn['arguments'] : '{}'
      }
    ];
  });
  const finish = classifyFinishReason(
    typeof choice?.['finish_reason'] === 'string' ? (choice['finish_reason'] as string) : undefined,
    toolCalls.length > 0
  );
  const usage = usageFromUnknown(body['usage'], 'openai');
  return settleTurn({
    content: typeof content === 'string' ? content : null,
    ...(typeof reasoning === 'string' && reasoning ? { reasoning } : {}),
    toolCalls,
    finishReason: finish,
    ...(usage ? { usage } : {})
  });
}

async function consumeOpenAiSse(
  frames: AsyncIterable<{ event: string; data: string }>,
  onDelta?: AdapterGenerateRequest['onDelta'],
  restoreToolName: (wireName: string) => string = (name) => name
): Promise<ProviderTurn> {
  let content = '';
  let reasoning = '';
  const calls = new Map<number, { id: string; name: string; arguments: string }>();
  let finishRaw: string | undefined;
  let done = false;
  let usage = usageFromUnknown(undefined, 'openai');
  for await (const frame of frames) {
    if (frame.data === '[DONE]') {
      done = true;
      break;
    }
    const payload = parseJsonData(frame.data);
    if (!payload) continue;
    usage = usageFromUnknown(payload['usage'], 'openai') ?? usage;
    const choices = asArray(payload['choices']) ?? [];
    for (const rawChoice of choices) {
      const choice = asRecord(rawChoice);
      if (!choice) continue;
      if (typeof choice['finish_reason'] === 'string' && choice['finish_reason'])
        finishRaw = choice['finish_reason'] as string;
      const delta = asRecord(choice['delta']);
      if (!delta) continue;
      if (typeof delta['reasoning_content'] === 'string' && delta['reasoning_content']) {
        reasoning += delta['reasoning_content'];
        onDelta?.({ reasoning: delta['reasoning_content'] });
      }
      if (typeof delta['content'] === 'string' && delta['content']) {
        content += delta['content'];
        onDelta?.({ text: delta['content'] });
      }
      for (const rawCall of asArray(delta['tool_calls']) ?? []) {
        const call = asRecord(rawCall);
        const fn = asRecord(call?.['function']);
        const index = typeof call?.['index'] === 'number' ? (call['index'] as number) : 0;
        const current = calls.get(index) ?? { id: '', name: '', arguments: '' };
        // Some compatible providers send empty identity fields on argument-only
        // continuation chunks. They do not revoke the identity from the first
        // chunk: clearing it here silently discards a complete tool call below.
        if (typeof call?.['id'] === 'string' && call['id']) current.id = call['id'];
        if (typeof fn?.['name'] === 'string' && fn['name'])
          current.name = restoreToolName(fn['name']);
        if (typeof fn?.['arguments'] === 'string') current.arguments += fn['arguments'];
        calls.set(index, current);
        onDelta?.({
          toolCall: {
            index,
            ...(current.id ? { id: current.id } : {}),
            ...(current.name ? { name: current.name } : {}),
            ...(fn && typeof fn['arguments'] === 'string' ? { arguments: fn['arguments'] } : {})
          }
        });
      }
    }
  }
  const toolCalls = [...calls.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, call]) => call)
    .filter((call) => call.id && call.name);
  return settleTurn(
    {
      content: content || null,
      ...(reasoning ? { reasoning } : {}),
      toolCalls,
      finishReason: classifyFinishReason(finishRaw, toolCalls.length > 0),
      ...(usage ? { usage } : {})
    },
    undefined,
    done || finishRaw !== undefined
  );
}

/** OpenAI Chat Completions adapter: Bearer auth, {base}/v1/chat/completions. */
export class OpenAIChatModelAdapter implements ModelClient {
  readonly id: string;
  private readonly options: ResolvedProviderOptions;

  constructor(options: ProviderModelOptions) {
    this.id = options.id ?? `openai-chat:${options.model}`;
    this.options = resolveProviderOptions(options);
  }

  async generate(request: AdapterGenerateRequest): Promise<ProviderTurn> {
    const system = joinedInstructions(request.instructions);
    const messages = toOpenAiMessages(request.transcript);
    if (system) messages.unshift({ role: 'system', content: system });
    // Slice G: strict OpenAI-compatible vendors (deepseek direct, live-probed)
    // enforce ^[a-zA-Z0-9_-]+$ on function names; capability ids are dotted.
    // Serializers sanitize on the way out; this map restores the original ids
    // in the vendor's tool_calls so dispatch routes them correctly.
    const restoreToolName = openAiToolNameRestorer(request.tools, request.transcript);
    const body: Record<string, unknown> = {
      model: this.options.model,
      messages,
      stream: request.stream === true,
      max_tokens: this.options.maxTokens
    };
    if (request.stream === true) body['stream_options'] = { include_usage: true };
    if (request.tools.length) body['tools'] = openAiTools(request.tools);
    return completeProviderTurn({
      protocol: 'openai.chat',
      url: `${versionedBase(this.options.baseUrl)}/chat/completions`,
      headers: { authorization: `Bearer ${this.options.apiKey}` },
      body,
      options: this.options,
      request,
      parseJson: (response) => parseOpenAiResponse(response, restoreToolName),
      consumeSse: (frames, onDelta) => consumeOpenAiSse(frames, onDelta, restoreToolName)
    });
  }
}
