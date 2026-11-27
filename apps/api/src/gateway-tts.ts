/**
 * Gateway-backed host speech: resolves an `openai.audio.speech` route from the
 * personal model catalog and synthesizes one utterance per request.
 *
 * Any OpenAI-compatible `/audio/speech` provider works (DashScope
 * compatible-mode qwen3-tts, OpenAI itself, …). Credentials stay inside this
 * trusted boundary; the host speech port never sees them.
 */
import { Buffer } from 'node:buffer';
import {
  PersonalLocalModelAccessPolicy,
  ProviderCredentialResolver,
  resolveAuthorizedModel,
  type ModelCatalogStore,
  type ModelPrincipal
} from '@keeco/model-gateway';

/** Same normalization the runtime audio adapter uses for provider bases. */
function versionedBase(baseUrl: string, fallback = '/v1'): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  return /\/v\d+[a-z]*$/i.test(trimmed) ? trimmed : `${trimmed}${fallback}`;
}

/** Bounded token safe for logs: a code, never a message (messages can embed URLs or hosts). */
const token = (value: unknown): string | undefined =>
  typeof value === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(value) ? value : undefined;

/**
 * Classifies a transport-level fetch failure. Node surfaces these as
 * `TypeError: fetch failed` with the real reason on `cause` (undici errors
 * carry a `code`, system errors carry `errno`/`syscall`), so the code is read
 * from the cause chain and never from its free-form message.
 */
export function transportReason(cause: unknown): string {
  const codes: string[] = [];
  let current = cause;
  for (let depth = 0; current && depth < 4; depth++) {
    const record = current as { code?: unknown; errno?: unknown; name?: unknown; cause?: unknown };
    const code = token(record.code) ?? token(record.errno);
    if (code) codes.push(code);
    else if (depth > 0) codes.push(token(record.name) ?? 'Error');
    current = record.cause;
  }
  return codes.length ? codes.join('|') : 'unknown';
}

/** Classifies a non-2xx provider answer by its JSON error code when present. */
export function rejectionReason(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { code?: unknown; type?: unknown } } | null;
    return token(parsed?.error?.code) ?? token(parsed?.error?.type) ?? 'http';
  } catch {
    return 'http';
  }
}

/**
 * Short provider message for operator diagnosis. Provider messages are the
 * only place that says *why* a voice or model was refused (e.g. "voice not
 * supported"), so they are worth keeping, but they are untrusted upstream
 * text: control characters are dropped, length is bounded, and anything that
 * looks like a credential, bearer token, URL or key-shaped secret is redacted.
 * Whole ANSI sequences are removed rather than the ESC byte alone, which
 * would leave the "[31m" parameters behind in the log line.
 */
export function upstreamExcerpt(body: string): string {
  let message = body;
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown } } | null;
    if (typeof parsed?.error?.message === 'string') message = parsed.error.message;
  } catch {
    /* not JSON: fall back to the raw body */
  }
  return (
    message
      // Provider text is untrusted and goes to the operator log: whole ANSI
      // escape sequences and control bytes are removed on purpose, so the
      // rule that normally forbids control characters in regexes is suppressed
      // line by line rather than weakened for the file.
      // eslint-disable-next-line no-control-regex -- strip ANSI escapes from untrusted provider text
      .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, ' ')
      // eslint-disable-next-line no-control-regex -- strip control bytes from untrusted provider text
      .replace(/[\u0000-\u001f\u007f]+/g, ' ')
      // Removed sequences each leave a space; collapse them so a message with
      // a line break reads as one line instead of with stray double spaces.
      .replace(/\s{2,}/g, ' ')
      .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
      .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, '[redacted]')
      .replace(/https?:\/\/\S+/gi, '[url]')
      .replace(/(?<=["'=:\s])[A-Za-z0-9_\-+/=.]{24,}(?=["'\s,}]|$)/g, '[redacted]')
      .trim()
      .slice(0, 300)
  );
}

/** Reads at most `limit` bytes of a (possibly failed) body as text. */
async function readBounded(body: ReadableStream<Uint8Array> | null, limit: number) {
  if (!body) return '';
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remaining = limit - received;
      chunks.push(value.byteLength > remaining ? value.subarray(0, remaining) : value);
      received += Math.min(value.byteLength, remaining);
      if (received >= limit) break;
    }
  } catch {
    /* a truncated or reset error body still yields what arrived */
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}

export interface GatewayTtsOptions {
  store: ModelCatalogStore;
  credentials: ProviderCredentialResolver;
  principal: ModelPrincipal;
}

/**
 * Operator-facing facts about one failed synthesis. Carried on the error so the
 * host log can explain a refusal without re-reading the catalog. Contains the
 * endpoint, the upstream model and voice, sizes and a classified reason.
 * Never the credential and never the narration text.
 */
export interface SpeechDiagnostic {
  url: string;
  model: string;
  voice: string;
  inputChars: number;
  status?: number;
  reason: string;
  upstreamMessage?: string;
}

/**
 * An error carrying operator diagnostics from a failed synthesis. Produced by
 * the gateway synthesizer and enriched with the utterance position by the
 * speech pipeline; the host log reads it through a bounded whitelist.
 */
export interface SpeechDiagnosticError extends Error {
  speechDiagnostic: SpeechDiagnostic;
}

/** Type guard for a diagnostic-bearing speech error (`undefined` otherwise). */
export function speechDiagnosticOf(error: unknown): SpeechDiagnostic | undefined {
  if (!(error instanceof Error)) return undefined;
  const detail = (error as Partial<SpeechDiagnosticError>).speechDiagnostic;
  return detail && typeof detail === 'object' ? detail : undefined;
}

export interface GatewayTtsVoice {
  modelId: string;
  voice: string;
  synthesize(input: {
    text: string;
    model: string;
    voice: string;
    signal: AbortSignal;
  }): Promise<Uint8Array>;
}

/** Resolves the first authorized `openai.audio.speech` route for a model id. */
export async function resolveGatewayTts(
  options: GatewayTtsOptions,
  modelId: string
): Promise<{ binding: Awaited<ReturnType<typeof resolveAuthorizedModel>> } | null> {
  const policy = new PersonalLocalModelAccessPolicy(options.store, async (actor) => [actor]);
  try {
    const binding = await resolveAuthorizedModel(
      options.store,
      policy,
      options.principal,
      modelId,
      'openai.audio.speech'
    );
    return { binding };
  } catch {
    return null;
  }
}

/** Builds the one-shot synthesizer for a resolved binding. */
export function gatewayTtsSynthesize(
  options: GatewayTtsOptions,
  binding: Awaited<ReturnType<typeof resolveAuthorizedModel>>
): GatewayTtsVoice['synthesize'] {
  return async ({ text, model, voice, signal }) => {
    const [provider, route] = await Promise.all([
      options.store.getProvider(binding.model.tenantId, binding.provider.id),
      options.store.getRoute(binding.model.tenantId, binding.route.id)
    ]);
    if (!provider || provider.status !== 'active' || provider.baseUrl !== binding.provider.baseUrl)
      throw new Error('app_host_speech_route_changed');
    if (!route || route.protocol !== 'openai.audio.speech')
      throw new Error('app_host_speech_route_changed');
    const apiKey = options.credentials.resolve(provider);
    const url = new URL(`${versionedBase(provider.baseUrl)}/audio/speech`);
    if (url.protocol !== 'https:') throw new Error('app_host_speech_endpoint_invalid');
    // Request facts for diagnostics. Never the credential, never the narration.
    const request = { url: url.toString(), model, voice, inputChars: Array.from(text).length };
    const failure = (code: string, detail: Record<string, unknown>, cause?: unknown) =>
      Object.assign(new Error(code, cause === undefined ? undefined : { cause }), {
        speechDiagnostic: { ...request, ...detail }
      });
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model,
        input: text,
        voice,
        response_format: 'mp3'
      }),
      signal
    }).catch((cause: unknown) => {
      // The transport failed before any status line existed: this is not a
      // provider refusal and changing the voice cannot fix it.
      if (signal.aborted) throw cause;
      throw failure(
        'app_host_speech_upstream_unreachable',
        { reason: transportReason(cause) },
        cause
      );
    });
    if (!response.ok) {
      // Bounded, classified excerpt of the provider's own answer. The full
      // body may echo request data or be arbitrarily large, so at most a few
      // kilobytes are read and only a short sanitized head is retained.
      const rejected = await readBounded(response.body, 4096);
      await response.body?.cancel().catch(() => undefined);
      throw failure(`app_host_speech_upstream_rejected_${response.status}`, {
        status: response.status,
        reason: rejectionReason(rejected),
        upstreamMessage: upstreamExcerpt(rejected)
      });
    }
    const audio = new Uint8Array(
      await response.arrayBuffer().catch((cause: unknown) => {
        if (signal.aborted) throw cause;
        throw failure('app_host_speech_upstream_interrupted', { status: response.status }, cause);
      })
    );
    return audio;
  };
}
