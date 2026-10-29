import type { ModelCatalogStore } from './catalog/port.js';
import type {
  CatalogActor,
  DiscoveredModel,
  ProtocolCheckRecord,
  ProviderRecord,
  ProviderProbePort
} from './catalog/types.js';
import { CatalogError } from './catalog/types.js';
import { ProviderCredentialResolver } from './credentials.js';

type FetchLike = typeof fetch;

/** Same convention as the runtime adapters: append /v1 unless the base has one. */
function versionedBase(baseUrl: string, fallback = '/v1'): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  return /\/v\d+[a-z]*$/.test(trimmed) ? trimmed : `${trimmed}${fallback}`;
}

interface ProbeSpec {
  readonly path: string;
  readonly method: 'GET' | 'POST';
  readonly auth: 'bearer' | 'x-api-key';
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
  'gemini.generate_content': { path: '/models', method: 'GET', auth: 'x-api-key' }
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
    protocol === 'gemini.generate_content'
      ? versionedBase(baseUrl, '/v1beta')
      : versionedBase(baseUrl);
  return { spec, url: `${base}${spec.path}` };
}

function headersFor(spec: ProbeSpec, credential: string): Record<string, string> {
  const headers: Record<string, string> = {
    ...(spec.auth === 'bearer'
      ? { authorization: `Bearer ${credential}` }
      : { 'x-api-key': credential })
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
  if (status === 404) return { endpointExists: false, failureKind: 'endpoint_missing' };
  if (status === 401 || status === 403)
    return { endpointExists: true, failureKind: 'auth_rejected' };
  if (status >= 500) return { endpointExists: true, failureKind: 'upstream_error' };
  if (status >= 400) return { endpointExists: true, failureKind: 'client_error' };
  return { endpointExists: true, failureKind: null };
}

export interface ProviderProbeOptions {
  readonly store: ModelCatalogStore;
  readonly credentials: ProviderCredentialResolver;
  readonly fetchImpl?: FetchLike;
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
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async discoverModels(
    provider: ProviderRecord,
    protocol?: 'openai.chat' | 'anthropic.messages'
  ): Promise<DiscoveredModel[]> {
    const credential = this.options.credentials.resolve(provider);
    const url = `${versionedBase(provider.baseUrl)}/models`;
    const response = await this.fetchJson(url, {
      headers:
        protocol === 'anthropic.messages' ||
        (protocol === undefined && provider.providerKey === 'anthropic')
          ? { 'x-api-key': credential, 'anthropic-version': '2023-06-01' }
          : { authorization: `Bearer ${credential}` }
    });
    const payload = response.json as { data?: unknown };
    const list = Array.isArray(payload.data)
      ? payload.data
      : Array.isArray(response.json)
        ? (response.json as unknown[])
        : [];
    const models: DiscoveredModel[] = [];
    for (const entry of list) {
      if (typeof entry !== 'object' || entry === null) continue;
      const id = (entry as { id?: unknown }).id;
      if (typeof id !== 'string' || id.length === 0) continue;
      const ownedBy = (entry as { owned_by?: unknown }).owned_by;
      const metadata = entry as Record<string, unknown>;
      const positiveCapacity = (value: unknown): value is number =>
        typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
      models.push({
        upstreamModelId: id,
        ownedBy: typeof ownedBy === 'string' ? ownedBy : null,
        ...(positiveCapacity(metadata['context_length'])
          ? { contextLength: metadata['context_length'] }
          : {}),
        ...(positiveCapacity(metadata['max_output_tokens'])
          ? { maxOutputTokens: metadata['max_output_tokens'] }
          : {})
      });
    }
    return models;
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
        headers: headersFor(spec, credential),
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 15_000)
      });
      status = response.status;
      // Drain without reading into any log: connection reuse only.
      await response.arrayBuffer().catch(() => undefined);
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
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 15_000)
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
      // Body intentionally discarded — only the shape matters, not the text.
    }
    if (!response.ok) {
      const classified = classify(response.status);
      throw new CatalogError(
        'modelhub_unavailable',
        502,
        `model discovery failed: ${classified.failureKind ?? 'http_error'} (${response.status})`
      );
    }
    return { json, status: response.status };
  }
}
