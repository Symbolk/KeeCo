import { materializeModelInput } from './content.js';
import { outputContent } from './output-content.js';
import type { ModelClient } from '@keeco/agent-protocol';
import { completeProviderTurn } from './complete.js';
import { versionedBase } from './http.js';
import { asArray, asRecord, classifyFinishReason, settleTurn, usageFromUnknown } from './parse.js';
import { parseJsonData } from './sse.js';
import { responsesInput } from './request-input.js';
import type {
  AdapterGenerateRequest,
  ProviderModelOptions,
  ProviderTurn,
  ResolvedProviderOptions
} from './types.js';
import { resolveProviderOptions } from './types.js';

function parseResponsesBody(body: Record<string, unknown>): ProviderTurn {
  const output = asArray(body['output']) ?? [];
  let content = '';
  const parts: import('@keeco/agent-protocol').ModelContentPart[] = [];
  const toolCalls: { id: string; name: string; arguments: string }[] = [];
  for (const raw of output) {
    const item = asRecord(raw);
    if (!item) continue;
    const type = typeof item['type'] === 'string' ? (item['type'] as string) : '';
    parts.push(
      ...outputContent(
        type === 'message' ? (asArray(item.content) ?? []) : [item],
        'openai.responses'
      )
    );
    if (type === 'function_call') {
      const id =
        (typeof item['call_id'] === 'string' && item['call_id']) ||
        (typeof item['id'] === 'string' && item['id']) ||
        '';
      if (typeof item['name'] === 'string' && id)
        toolCalls.push({
          id,
          name: item['name'] as string,
          arguments: typeof item['arguments'] === 'string' ? (item['arguments'] as string) : '{}'
        });
      continue;
    }
    if (type === 'message' || type === '') {
      for (const rawPart of asArray(item['content']) ?? []) {
        const part = asRecord(rawPart);
        if (!part) continue;
        const partType =
          typeof part['type'] === 'string' ? (part['type'] as string) : 'output_text';
        if ((partType === 'output_text' || partType === 'text') && typeof part['text'] === 'string')
          content += part['text'];
      }
      if (!asArray(item['content']) && typeof item['content'] === 'string')
        content += item['content'];
    }
  }
  const incomplete = asRecord(body['incomplete_details']);
  const status = typeof body['status'] === 'string' ? (body['status'] as string) : '';
  const rawFinish =
    (typeof incomplete?.['reason'] === 'string' && (incomplete['reason'] as string)) || status;
  const usage = usageFromUnknown(body['usage'], 'openai');
  return settleTurn({
    content: content || null,
    ...(parts.some((part) => part.type !== 'text') ? { contentParts: parts } : {}),
    toolCalls,
    finishReason: classifyFinishReason(rawFinish, toolCalls.length > 0),
    ...(usage ? { usage } : {})
  });
}

async function consumeResponsesSse(
  frames: AsyncIterable<{ event: string; data: string }>,
  onDelta?: AdapterGenerateRequest['onDelta']
): Promise<ProviderTurn> {
  let content = '';
  const calls = new Map<number, { id: string; name: string; arguments: string }>();
  let finishRaw: string | undefined;
  let usage = usageFromUnknown(undefined, 'openai');
  for await (const frame of frames) {
    const payload = parseJsonData(frame.data);
    if (!payload) continue;
    const type =
      frame.event || (typeof payload['type'] === 'string' ? (payload['type'] as string) : '');
    if (type === 'response.output_text.delta' && typeof payload['delta'] === 'string') {
      content += payload['delta'];
      onDelta?.({ text: payload['delta'] as string });
      continue;
    }
    if (type === 'response.output_item.added') {
      const item = asRecord(payload['item']);
      const index =
        typeof payload['output_index'] === 'number'
          ? (payload['output_index'] as number)
          : calls.size;
      if (item && item['type'] === 'function_call') {
        calls.set(index, {
          id:
            (typeof item['call_id'] === 'string' && (item['call_id'] as string)) ||
            (typeof item['id'] === 'string' && (item['id'] as string)) ||
            '',
          name: typeof item['name'] === 'string' ? (item['name'] as string) : '',
          arguments: typeof item['arguments'] === 'string' ? (item['arguments'] as string) : ''
        });
      }
      continue;
    }
    if (type === 'response.function_call_arguments.delta' && typeof payload['delta'] === 'string') {
      const index =
        typeof payload['output_index'] === 'number' ? (payload['output_index'] as number) : 0;
      const current = calls.get(index) ?? { id: '', name: '', arguments: '' };
      current.arguments += payload['delta'] as string;
      calls.set(index, current);
      onDelta?.({ toolCall: { index, arguments: payload['delta'] as string } });
      continue;
    }
    const response = asRecord(payload['response']) ?? payload;
    usage = usageFromUnknown(response['usage'], 'openai') ?? usage;
    const incomplete = asRecord(response['incomplete_details']);
    if (typeof incomplete?.['reason'] === 'string') finishRaw = incomplete['reason'] as string;
    else if (typeof response['status'] === 'string') finishRaw = response['status'] as string;
    if (type === 'response.completed' || type === 'response.incomplete') {
      const nested = parseResponsesBody(response);
      const settledUsage = nested.usage ?? usage;
      return settleTurn({
        content: nested.content || content || null,
        ...(nested.contentParts ? { contentParts: nested.contentParts } : {}),
        toolCalls: nested.toolCalls.length
          ? nested.toolCalls
          : [...calls.values()].filter((call) => call.id && call.name),
        finishReason: nested.finishReason,
        ...(settledUsage ? { usage: settledUsage } : {})
      });
    }
  }
  const toolCalls = [...calls.values()].filter((call) => call.id && call.name);
  return settleTurn(
    {
      content: content || null,
      toolCalls,
      finishReason: classifyFinishReason(finishRaw, toolCalls.length > 0),
      ...(usage ? { usage } : {})
    },
    undefined,
    false
  );
}

/** OpenAI Responses adapter: Bearer auth, {base}/v1/responses. */
export class OpenAIResponsesModelAdapter implements ModelClient {
  readonly id: string;
  private readonly options: ResolvedProviderOptions;

  constructor(options: ProviderModelOptions) {
    this.id = options.id ?? `openai-responses:${options.model}`;
    this.options = resolveProviderOptions(options);
  }

  async generate(request: AdapterGenerateRequest): Promise<ProviderTurn> {
    const rendered = await materializeModelInput(request);
    const body: Record<string, unknown> = {
      ...responsesInput(rendered, this.options.model),
      stream: request.stream === true,
      max_output_tokens: this.options.maxTokens
    };
    return completeProviderTurn({
      protocol: 'openai.responses',
      url: `${versionedBase(this.options.baseUrl)}/responses`,
      headers: { authorization: `Bearer ${this.options.apiKey}` },
      body,
      options: this.options,
      request,
      parseJson: parseResponsesBody,
      consumeSse: consumeResponsesSse
    });
  }
}
