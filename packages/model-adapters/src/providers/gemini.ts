import { materializeModelInput } from './content.js';
import { outputContent } from './output-content.js';
import type { ModelClient } from '@keeco/agent-protocol';
import { completeProviderTurn } from './complete.js';
import { ProviderHttpError } from './errors.js';
import { asArray, asRecord, classifyGeminiFinish, settleTurn, usageFromUnknown } from './parse.js';
import { parseJsonData } from './sse.js';
import { geminiTools, joinedInstructions, toGeminiContents } from './transcript.js';
import type {
  AdapterGenerateRequest,
  ProviderModelOptions,
  ProviderTurn,
  ResolvedProviderOptions
} from './types.js';
import { resolveProviderOptions } from './types.js';

const VERSION_SEGMENT = /\/v\d+[a-z]*$/i;

export function geminiBase(baseUrl: string): string {
  let trimmed = baseUrl.replace(/\/+$/, '');
  if (/\/openai$/i.test(trimmed)) trimmed = trimmed.replace(/\/openai$/i, '');
  if (/\/v1$/i.test(trimmed)) trimmed = trimmed.replace(/\/v1$/i, '/v1beta');
  else if (!VERSION_SEGMENT.test(trimmed)) trimmed = `${trimmed}/v1beta`;
  return trimmed;
}

function parseGeminiBody(body: Record<string, unknown>): ProviderTurn {
  const candidate = asRecord(asArray(body['candidates'])?.[0]);
  const content = asRecord(candidate?.['content']);
  const parts = asArray(content?.['parts']) ?? [];
  let text = '';
  const toolCalls: { id: string; name: string; arguments: string }[] = [];
  let callIndex = 0;
  for (const raw of parts) {
    const part = asRecord(raw);
    if (!part) continue;
    if (typeof part['text'] === 'string') text += part['text'];
    const fn = asRecord(part['functionCall']);
    if (fn && typeof fn['name'] === 'string') {
      callIndex += 1;
      toolCalls.push({
        id: `gemini_call_${callIndex}`,
        name: fn['name'] as string,
        arguments: JSON.stringify(fn['args'] ?? {})
      });
    }
  }
  if (!candidate)
    throw new ProviderHttpError(
      'provider_invalid_response',
      200,
      'model provider response carried no message'
    );
  const finishRaw =
    typeof candidate['finishReason'] === 'string'
      ? (candidate['finishReason'] as string)
      : undefined;
  const usage = usageFromUnknown(body['usageMetadata'], 'gemini');
  return settleTurn({
    content: text || null,
    contentParts: outputContent(parts, 'gemini.generate_content'),
    toolCalls,
    finishReason: classifyGeminiFinish(finishRaw, toolCalls.length > 0),
    ...(usage ? { usage } : {})
  });
}

function geminiFinishOf(payload: Record<string, unknown>): string | undefined {
  const finish = asRecord(asArray(payload['candidates'])?.[0])?.['finishReason'];
  return typeof finish === 'string' ? finish : undefined;
}

async function consumeGeminiSse(
  frames: AsyncIterable<{ event: string; data: string }>,
  onDelta?: AdapterGenerateRequest['onDelta'],
  _wireBody?: Record<string, unknown>,
  onMediaProgress?: () => void
): Promise<ProviderTurn> {
  let text = '';
  const media: import('@keeco/agent-protocol').ModelContentPart[] = [];
  const toolCalls: { id: string; name: string; arguments: string }[] = [];
  let finishRaw: string | undefined;
  let usage = usageFromUnknown(undefined, 'gemini');
  let callIndex = 0;
  for await (const frame of frames) {
    const payload = parseJsonData(frame.data);
    if (!payload) continue;
    usage = usageFromUnknown(payload['usageMetadata'], 'gemini') ?? usage;
    try {
      const parsed = parseGeminiBody(payload);
      const emitted = parsed.contentParts?.filter((part) => part.type !== 'text') ?? [];
      media.push(...emitted);
      if (emitted.length) onMediaProgress?.();
      if (parsed.content) {
        const piece = parsed.content.startsWith(text)
          ? parsed.content.slice(text.length)
          : parsed.content;
        if (piece) {
          text = parsed.content.startsWith(text) ? parsed.content : text + piece;
          onDelta?.({ text: piece });
        } else text = parsed.content;
      }
      for (const call of parsed.toolCalls) {
        if (
          toolCalls.some(
            (existing) => existing.name === call.name && existing.arguments === call.arguments
          )
        )
          continue;
        callIndex += 1;
        const next = { ...call, id: call.id || `gemini_call_${callIndex}` };
        toolCalls.push(next);
        onDelta?.({
          toolCall: {
            index: toolCalls.length - 1,
            id: next.id,
            name: next.name,
            arguments: next.arguments
          }
        });
      }
      finishRaw = geminiFinishOf(payload) ?? finishRaw;
    } catch (error) {
      if (
        error instanceof ProviderHttpError &&
        (error.code === 'provider_invalid_response' || error.code === 'provider_empty_completion')
      ) {
        finishRaw = geminiFinishOf(payload) ?? finishRaw;
        continue;
      }
      throw error;
    }
  }
  return settleTurn(
    {
      content: text || null,
      ...(media.length ? { contentParts: [{ type: 'text' as const, text }, ...media] } : {}),
      toolCalls,
      finishReason: classifyGeminiFinish(finishRaw, toolCalls.length > 0),
      ...(usage ? { usage } : {})
    },
    undefined,
    finishRaw !== undefined
  );
}

/** Gemini generateContent adapter: x-goog-api-key, {base}/v1beta/models/{id}:generateContent. */
export class GeminiGenerateContentModelAdapter implements ModelClient {
  readonly id: string;
  private readonly options: ResolvedProviderOptions;

  constructor(options: ProviderModelOptions) {
    this.id = options.id ?? `gemini-generate-content:${options.model}`;
    this.options = resolveProviderOptions(options);
  }

  async generate(request: AdapterGenerateRequest): Promise<ProviderTurn> {
    const rendered = await materializeModelInput(request);
    const stream = request.stream === true;
    const operation = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
    const system = joinedInstructions(request.instructions);
    const body: Record<string, unknown> = {
      contents: toGeminiContents(rendered.transcript),
      generationConfig: { maxOutputTokens: this.options.maxTokens }
    };
    // Skill instructions ride Gemini's systemInstruction channel (E01 round-5).
    if (system) body['systemInstruction'] = { parts: [{ text: system }] };
    if (request.tools.length) body['tools'] = geminiTools(request.tools);
    return completeProviderTurn({
      protocol: 'gemini.generate_content',
      url: `${geminiBase(this.options.baseUrl)}/models/${encodeURIComponent(this.options.model)}:${operation}`,
      headers: { 'x-goog-api-key': this.options.apiKey },
      body,
      options: this.options,
      request,
      parseJson: parseGeminiBody,
      consumeSse: consumeGeminiSse
    });
  }
}
