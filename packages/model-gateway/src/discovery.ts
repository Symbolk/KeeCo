import { geminiBase, versionedBase } from '@keeco/model-adapters/providers/endpoint-base';
import type { LanguageProtocol } from '@keeco/contracts/language-protocol';
import { PROVIDER_MODEL_CAPABILITIES, type ProviderModelCapability } from '@keeco/contracts';
import type { ModelCatalogStore } from './catalog/port.js';
import type {
  CatalogActor,
  DiscoveredModel,
  ProtocolCheckRecord,
  ProviderRecord,
  ProviderProbePort
} from './catalog/types.js';
import { CatalogError, providerDiscoveryProtocol } from './catalog/types.js';
import { ProviderCredentialResolver } from './credentials.js';

type FetchLike = typeof fetch;

interface ProbeSpec {
  readonly path: string;
  readonly method: 'GET' | 'POST';
  readonly auth: 'bearer' | 'x-api-key' | 'x-goog-api-key';
  readonly headers?: Record<string, string>;
  readonly body?: Record<string, unknown>;
}

/**
 * Minimal handshakes per language protocol, matching the endpoint paths the
 * runtime adapters actually call. A non-404 answer (even 401) proves the
 * endpoint exists; 404 marks endpointExists=false.
 */
const PROBES: Readonly<Record<string, ProbeSpec>> = {
  'openai.chat': {
    path: '/chat/completions',
    method: 'POST',
    auth: 'bearer',
    body: { model: 'probe', max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] }
  },
  'ark.chat': {
    path: '/chat/completions',
    method: 'POST',
    auth: 'bearer',
    body: { model: 'probe', max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] }
  },
  'openai.responses': {
    path: '/responses',
    method: 'POST',
    auth: 'bearer',
    body: { model: 'probe', max_output_tokens: 1, input: 'ping' }
  },
  'anthropic.messages': {
    path: '/messages',
    method: 'POST',
    auth: 'x-api-key',
    headers: { 'anthropic-version': '2023-06-01' },
    body: { model: 'probe', max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] }
  },
  'gemini.generate_content': { path: '/models', method: 'GET', auth: 'x-goog-api-key' }
};

function probeFor(protocol: string, baseUrl: string): { spec: ProbeSpec; url: string } {
  const spec = PROBES[protocol.trim().toLowerCase()];
  if (!spec)
    throw new CatalogError(
      'modelhub_protocol_unsupported',
      400,
      `protocol ${protocol} has no probe endpoint`
    );
  const base =
    protocol === 'gemini.generate_content' ? geminiBase(baseUrl) : versionedBase(baseUrl);
  return { spec, url: `${base}${spec.path}` };
}

function positiveCapacity(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function firstCapacity(...values: unknown[]): number | undefined {
  return values.find(positiveCapacity);
}

/** Anthropic model lists report support as `{ supported: true }`. Absence is unknown, not a denial. */
function capabilitySupported(node: unknown) {
  if (node === true) return true;
  return (
    typeof node === 'object' &&
    node !== null &&
    (node as { supported?: unknown }).supported === true
  );
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function declaredCapabilities(metadata: Record<string, unknown>): ProviderModelCapability[] {
  const capabilities = record(metadata.capabilities);
  const architecture = record(metadata.architecture);
  const supportedParameters = Array.isArray(metadata.supported_parameters)
    ? metadata.supported_parameters
    : [];
  return PROVIDER_MODEL_CAPABILITIES.filter((capability) => {
    switch (capability) {
      case 'tools':
        return capabilitySupported(capabilities.tools) || supportedParameters.includes('tools');
      case 'reasoning':
        return (
          capabilitySupported(capabilities.thinking) || supportedParameters.includes('reasoning')
        );
      case 'web-search':
        return capabilitySupported(record(capabilities.server_tools).web_search);
      default: {
        const [modality, direction] = capability.split('-');
        const modalities = architecture[`${direction}_modalities`];
        return (
          capabilitySupported(capabilities[`${modality}_${direction}`]) ||
          (capability === 'document-input' && capabilitySupported(capabilities.pdf_input)) ||
          (Array.isArray(modalities) &&
            (modalities.includes(modality) ||
              (capability === 'document-input' && modalities.includes('file'))))
        );
      }
    }
  });
}

function headersFor(spec: ProbeSpec, credential: string): Record<string, string> {
  const headers: Record<string, string> = {
    ...(spec.auth === 'bearer'
      ? { authorization: `Bearer ${credential}` }
      : { [spec.auth]: credential })
  };
  if (spec.method === 'POST') headers['content-type'] = 'application/json';
  return { ...headers, ...spec.headers };
}

/**
 * Upstream response classification without body leakage (R02 lesson): the
 * failure kind, HTTP status, and upstream request id are safe; the body is not.
 */
function classify(status: number | null): { endpointExists: boolean; failureKind: string | null } {
  if (status === null) return { endpointExists: false, failureKind: 'network_error' };
  if (status >= 300 && status < 400)
    return { endpointExists: true, failureKind: 'redirect_refused' };
  if (status === 404) return { endpointExists: false, failureKind: 'endpoint_missing' };
  if (status === 401 || status === 403)
    return { endpointExists: true, failureKind: 'auth_rejected' };
  if (status >= 500) return { endpointExists: true, failureKind: 'upstream_error' };
  if (status >= 400) return { endpointExists: true, failureKind: 'client_error' };
  return { endpointExists: true, failureKind: null };
}

function parseDiscoveredModels(list: unknown[], gemini: boolean): DiscoveredModel[] {
  const models: DiscoveredModel[] = [];
  for (const entry of list) {
    if (typeof entry !== 'object' || entry === null) continue;
    const metadata = entry as Record<string, unknown>;
    if (
      gemini &&
      !(
        Array.isArray(metadata.supportedGenerationMethods) &&
        metadata.supportedGenerationMethods.includes('generateContent')
      )
    )
      continue;
    const id =
      gemini && typeof metadata.name === 'string'
        ? metadata.name.replace(/^models\//, '')
        : metadata.id;
    if (typeof id !== 'string' || id.length === 0) continue;
    const ownedBy = metadata.owned_by;
    const contextLength = gemini
      ? metadata.inputTokenLimit
      : firstCapacity(metadata.context_length, metadata.max_input_tokens);
    const maxOutputTokens = gemini
      ? metadata.outputTokenLimit
      : firstCapacity(metadata.max_output_tokens, metadata.max_tokens);
    const declared = declaredCapabilities(metadata);
    models.push({
      upstreamModelId: id,
      ownedBy: typeof ownedBy === 'string' ? ownedBy : null,
      ...(positiveCapacity(contextLength) ? { contextLength } : {}),
      ...(positiveCapacity(maxOutputTokens) ? { maxOutputTokens } : {}),
      ...(declared.includes('image-input') ? { vision: true } : {}),
      ...(declared.includes('reasoning') ? { reasoning: true } : {}),
      ...(declared.length ? { providerCapabilities: declared } : {})
    });
  }
  return models;
}

export interface ProviderProbeOptions {
  readonly store: ModelCatalogStore;
  readonly credentials: ProviderCredentialResolver;
  readonly fetchImpl: FetchLike;
  readonly timeoutMs?: number;
}

// `DiscoveredModel` moved to catalog/types.ts (the shared record layer) so
// the structural ProviderProbePort there can name it without importing this
// Node-coupled module.
export type { DiscoveredModel } from './catalog/types.js';

/**
 * Provider probing: model discovery ({base}/models) and per-protocol
 * handshakes whose evidence lands in provider_protocol_checks. All failures
 * are sanitized to kind/status/upstream-request-id — never response bodies or
 * credential material. Implements the structural `ProviderProbePort`; the
 * catalog service accepts any conforming object.
 */
export class ProviderProbe implements ProviderProbePort {
  private readonly fetchImpl: FetchLike;
  constructor(private readonly options: ProviderProbeOptions) {
    this.fetchImpl = options.fetchImpl;
  }

  async discoverModels(
    provider: ProviderRecord,
    protocol?: LanguageProtocol,
    onPage?: (size: number) => void
  ): Promise<DiscoveredModel[]> {
    const credential = this.options.credentials.resolve(provider);
    const language = providerDiscoveryProtocol(provider, protocol);
    const gemini = language === 'gemini.generate_content';
    const base = gemini ? geminiBase(provider.baseUrl) : versionedBase(provider.baseUrl);
    const url = new URL(base + '/models');
    const headers = headersFor({ ...PROBES[language]!, method: 'GET' }, credential);
    const signal = AbortSignal.timeout(this.options.timeoutMs ?? 15_000);
    const models = new Map<string, DiscoveredModel>();
    const visited = new Set<string>();
    while (true) {
      const { json } = await this.fetchJson(url.href, { headers, redirect: 'error', signal });
      const payload = record(json);
      const list = gemini ? payload.models : (payload.data ?? json);
      if (!Array.isArray(list))
        throw new CatalogError('modelhub_unavailable', 502, '供应商返回的模型列表格式无效。');
      onPage?.(list.length);
      for (const model of parseDiscoveredModels(list, gemini))
        models.set(model.upstreamModelId, model);
      const more = gemini
        ? Boolean(payload.nextPageToken)
        : language === 'anthropic.messages' && payload.has_more === true;
      if (!more) return [...models.values()];
      const cursor = gemini ? payload.nextPageToken : payload.last_id;
      if (typeof cursor !== 'string' || !cursor || visited.has(cursor))
        throw new CatalogError('modelhub_unavailable', 502, '供应商返回了无效的模型列表分页游标。');
      visited.add(cursor);
      url.searchParams.set(gemini ? 'pageToken' : 'after_id', cursor);
    }
  }

  async checkProtocol(
    actor: CatalogActor,
    provider: ProviderRecord,
    protocol: string,
    upstreamModelId?: string
  ): Promise<ProtocolCheckRecord> {
    const credential = this.options.credentials.resolve(provider);
    const { spec, url } = probeFor(protocol, provider.baseUrl);
    const body =
      spec.body !== undefined && upstreamModelId !== undefined
        ? { ...spec.body, model: upstreamModelId }
        : spec.body;
    const started = Date.now();
    let status: number | null = null;
    let upstreamRequestId: string | null = null;
    let networkFailure = false;
    try {
      const response = await this.fetchImpl(url, {
        method: spec.method,
        redirect: 'error',
        headers: headersFor(spec, credential),
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 15_000)
      });
      status = response.status;
      // A handshake needs only the status and headers.
      await response.body?.cancel();
      const requestId = response.headers.get('x-request-id') ?? response.headers.get('request-id');
      upstreamRequestId = requestId;
    } catch {
      networkFailure = true;
    }
    const classified = networkFailure ? classify(null) : classify(status);
    const latencyMs = Date.now() - started;
    return this.options.store.appendProtocolCheck({
      tenantId: provider.tenantId,
      providerId: provider.id,
      actorUserId: actor.userId,
      protocol,
      status: classified.failureKind === null ? 'passed' : 'failed',
      endpointPath: new URL(url).pathname,
      endpointExists: classified.endpointExists,
      statusCode: status,
      latencyMs,
      upstreamRequestId,
      failureKind: classified.failureKind
    });
  }

  private async fetchJson(
    url: string,
    init: RequestInit
  ): Promise<{ json: unknown; status: number }> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        ...init,
        signal: init.signal ?? AbortSignal.timeout(this.options.timeoutMs ?? 15_000)
      });
    } catch {
      throw new CatalogError(
        'modelhub_unavailable',
        502,
        `provider endpoint unreachable: ${new URL(url).host}`
      );
    }
    let json: unknown = null;
    try {
      json = await response.json();
    } catch {
      if (init.signal?.aborted)
        throw new CatalogError('modelhub_unavailable', 502, '读取供应商模型列表超时。');
      // Body intentionally discarded — only the shape matters, not the text.
    }
    if (!response.ok) {
      const classified = classify(response.status);
      const hint =
        classified.failureKind === 'endpoint_missing'
          ? ' Check the base URL does not include extra path segments such as /chat/completions.'
          : '';
      throw new CatalogError(
        'modelhub_unavailable',
        502,
        `model discovery failed: ${classified.failureKind ?? 'http_error'} (${response.status}).${hint}`
      );
    }
    return { json, status: response.status };
  }
}
