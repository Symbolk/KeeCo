import { classifyAbort, ProviderHttpError } from './errors.js';
import { readResponseLimited } from './http.js';

export interface SseFrame {
  event: string;
  data: string;
}

function parseBlock(block: string): SseFrame | null {
  let event = 'message';
  const data: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue;
    const split = line.indexOf(':');
    const field = split === -1 ? line : line.slice(0, split);
    const value = split === -1 ? '' : line.slice(split + 1).replace(/^ /, '');
    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
  }
  if (!data.length) return null;
  return { event, data: data.join('\n') };
}

/**
 * Reads an SSE body under the same size cap as JSON responses. Yields frames
 * as they complete so callers can abort mid-stream and still keep usage seen
 * so far.
 */
export async function* iterateSse(
  response: Response,
  maxBytes: number,
  timeoutMs: number,
  caller?: AbortSignal,
  /** Called on every received chunk, before it is parsed. */
  onChunk?: () => void
): AsyncGenerator<SseFrame> {
  const reader = response.body?.getReader();
  if (!reader) {
    const raw = await readResponseLimited(response, maxBytes);
    yield* framesFromText(raw.toString('utf8'));
    return;
  }
  const decoder = new TextDecoder();
  let buffer = '';
  let total = 0;
  try {
    for (;;) {
      if (caller?.aborted) throw classifyAbort(caller, timeoutMs);
      const { done, value } = await reader.read();
      if (done) break;
      onChunk?.();
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new ProviderHttpError(
          'provider_response_too_large',
          response.status,
          'model provider response exceeded size limit'
        );
      }
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() ?? '';
      for (const block of parts) {
        const frame = parseBlock(block);
        if (frame) yield frame;
      }
    }
    buffer += decoder.decode();
    const trailing = parseBlock(buffer);
    if (trailing) yield trailing;
  } catch (error) {
    if (error instanceof ProviderHttpError) throw error;
    throw classifyAbort(caller, timeoutMs);
  }
}

function* framesFromText(text: string): Generator<SseFrame> {
  for (const block of text.split(/\r?\n\r?\n/)) {
    const frame = parseBlock(block);
    if (frame) yield frame;
  }
}

export function parseJsonData(data: string): Record<string, unknown> | null {
  if (data === '[DONE]') return null;
  try {
    const parsed = JSON.parse(data) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}
