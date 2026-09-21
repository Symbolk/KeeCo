import { classifyAbort, ProviderHttpError } from './errors.js';
import type { AdapterGenerateRequest } from './types.js';

const VERSION_SEGMENT = /\/v\d+[a-z]*$/i;

export function versionedBase(baseUrl: string, fallback = '/v1'): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  return VERSION_SEGMENT.test(trimmed) ? trimmed : `${trimmed}${fallback}`;
}

export function combineSignals(
  timeoutMs: number,
  caller?: AbortSignal
): { signal: AbortSignal; timeout: AbortSignal } {
  const timeout = AbortSignal.timeout(timeoutMs);
  return {
    timeout,
    signal: caller ? AbortSignal.any([timeout, caller]) : timeout
  };
}

async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Closing a failed upstream body is best-effort.
  }
}

async function readLimited(response: Response, maxBytes: number): Promise<Buffer> {
  const declared = Number(response.headers.get('content-length') ?? Number.NaN);
  if (Number.isFinite(declared) && declared > maxBytes) {
    await discardBody(response);
    throw new ProviderHttpError(
      'provider_response_too_large',
      response.status,
      'model provider response exceeded size limit'
    );
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new ProviderHttpError(
        'provider_response_too_large',
        response.status,
        'model provider response exceeded size limit'
      );
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

function classifyHttpStatus(status: number): ProviderHttpError {
  if (status >= 300 && status < 400)
    return new ProviderHttpError(
      'provider_redirect',
      status,
      `model provider redirected with HTTP ${status}`
    );
  return new ProviderHttpError('provider_http_error', status, `model provider HTTP ${status}`);
}

export interface ProviderJsonResult {
  kind: 'json';
  body: Record<string, unknown>;
}

export interface ProviderStreamResult {
  kind: 'stream';
  response: Response;
}

export async function postProvider(input: {
  url: string;
  headers: Record<string, string>;
  body: unknown;
  timeoutMs: number;
  maxResponseBytes: number;
  request: AdapterGenerateRequest;
}): Promise<ProviderJsonResult | ProviderStreamResult> {
  const { signal, timeout } = combineSignals(input.timeoutMs, input.request.signal);
  let response: Response;
  try {
    response = await fetch(input.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...input.headers },
      body: JSON.stringify(input.body),
      redirect: 'manual',
      signal
    });
  } catch (error) {
    if (error instanceof ProviderHttpError) throw error;
    if (error instanceof Error && error.name === 'TimeoutError')
      throw new ProviderHttpError(
        'provider_timeout',
        0,
        `model provider timed out after ${input.timeoutMs}ms`
      );
    if (signal.aborted) throw classifyAbort(signal, input.timeoutMs);
    throw new ProviderHttpError('provider_unreachable', 0, 'model provider unreachable');
  }
  if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
    await discardBody(response);
    throw classifyHttpStatus(response.status || 302);
  }
  if (!response.ok) {
    await discardBody(response);
    throw classifyHttpStatus(response.status);
  }
  const stream = input.request.stream === true;
  const media = (response.headers.get('content-type') ?? '').toLowerCase();
  if (stream && media.includes('text/event-stream')) {
    const declared = Number(response.headers.get('content-length') ?? Number.NaN);
    if (Number.isFinite(declared) && declared > input.maxResponseBytes) {
      await discardBody(response);
      throw new ProviderHttpError(
        'provider_response_too_large',
        response.status,
        'model provider response exceeded size limit'
      );
    }
    return { kind: 'stream', response };
  }
  try {
    const raw = await readLimited(response, input.maxResponseBytes);
    const text = raw.toString('utf8');
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      throw new ProviderHttpError(
        'provider_invalid_response',
        response.status,
        'model provider returned an illegal JSON body'
      );
    return { kind: 'json', body: parsed as Record<string, unknown> };
  } catch (error) {
    if (error instanceof ProviderHttpError) throw error;
    if (timeout.aborted || input.request.signal?.aborted)
      throw classifyAbort(signal, input.timeoutMs);
    throw new ProviderHttpError(
      'provider_invalid_response',
      0,
      'model provider returned a non-JSON body'
    );
  }
}

export async function readResponseLimited(response: Response, maxBytes: number): Promise<Buffer> {
  return readLimited(response, maxBytes);
}
