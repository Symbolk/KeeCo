import { createHash, createHmac } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import type { FastifyReply, FastifyRequest } from 'fastify';

/**
 * Shared wire machinery for the ported Plugin Market surface (legacy
 * pluginmarket + pluginruntime transport). Two error-code families exactly
 * as the old handlers kept them; the RFC9457 problem envelope with optional
 * extension fields (violations, operationHandle); the three cursor codecs
 * (HMAC offers cursor, unsigned enterprise-catalog cursor); digest/id
 * helpers.
 */

export const MARKET_PERMISSIONS = {
  read: 'workspace.access',
  operate: 'agent.manage',
  manage: 'tenant.manage'
} as const;

export type MarketErrorCode =
  | 'plugin_market_invalid_request'
  | 'plugin_market_not_configured'
  | 'plugin_market_not_found'
  | 'plugin_market_conflict'
  | 'plugin_market_unavailable'
  | 'plugin_market_cursor_invalid'
  | 'plugin_market_permission_denied'
  | 'plugin_selection_rejected'
  | 'plugin_market_visibility_denied'
  | 'plugin_release_in_use'
  | 'plugin_bundle_too_large'
  | 'plugin_bundle_invalid'
  | 'plugin_source_policy_conflict'
  | 'idempotency_key_required'
  | 'plugin_installation_not_configured'
  | 'plugin_installation_not_found'
  | 'plugin_installation_operation_not_found'
  | 'plugin_installation_operation_unavailable'
  | 'plugin_installation_retirement_unavailable'
  | 'plugin_activation_not_configured'
  | 'plugin_activation_operation_not_found'
  | 'plugin_activation_operation_unavailable'
  | 'plugin_activation_lease_not_found'
  | 'plugin_configuration_not_configured'
  | 'plugin_configuration_not_found'
  | 'plugin_configuration_unavailable'
  | 'plugin_catalog_not_configured'
  | 'plugin_runtime_not_configured'
  | 'community_cursor_invalid';

export class MarketError extends Error {
  constructor(
    readonly status: number,
    readonly code: MarketErrorCode,
    message: string,
    readonly extensions: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = 'MarketError';
  }
}

export const marketFail = {
  invalid: (message: string) => new MarketError(400, 'plugin_market_invalid_request', message),
  notConfigured: () =>
    new MarketError(503, 'plugin_market_not_configured', 'Plugin Market is not configured.'),
  notFound: () =>
    new MarketError(
      404,
      'plugin_market_not_found',
      'The requested Plugin Market resource was not found.'
    ),
  conflict: (message: string) => new MarketError(409, 'plugin_market_conflict', message),
  cursor: () =>
    new MarketError(400, 'plugin_market_cursor_invalid', 'The catalog cursor is invalid.'),
  selection: (violations: unknown[], message: string) =>
    new MarketError(422, 'plugin_selection_rejected', message, { violations }),
  denied: () =>
    new MarketError(
      403,
      'plugin_market_permission_denied',
      'Plugin Market permission is required.'
    ),
  idempotency: () =>
    new MarketError(400, 'idempotency_key_required', 'An idempotency key is required.')
};

/** RFC9457 problem envelope with the legacy extensions ("error" mirrors detail). */
export function marketProblem(
  reply: FastifyReply,
  request: FastifyRequest,
  error: unknown
): FastifyReply {
  const failure =
    error instanceof MarketError
      ? error
      : new MarketError(500, 'plugin_market_invalid_request', 'Plugin Market internal error.');
  const detail = `${failure.message} [${failure.code}]`;
  return reply.code(failure.status).send({
    type: 'about:blank',
    title: failure.message,
    status: failure.status,
    code: failure.code,
    detail,
    error: detail,
    requestId: request.id,
    ...failure.extensions
  });
}

// ---------------------------------------------------------------------------
// digests, ids, canonical JSON
// ---------------------------------------------------------------------------

export const sha256Hex = (value: string): string =>
  createHash('sha256').update(value).digest('hex');

export const canonicalJson = (value: unknown): string => JSON.stringify(sortValue(value));

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([key, entry]) => [key, sortValue(entry)])
    );
  }
  return value;
}

export const digestOf = (value: unknown): string => `sha256:${sha256Hex(canonicalJson(value))}`;
export const newId = (_prefix: string): string => newEntityId();
export const isDigest = (value: string): boolean => /^sha256:[0-9a-f]{64}$/.test(value);

// ---------------------------------------------------------------------------
// cursor codecs (legacy transport/http/cursor.go + enterprise_cursor.go)
// ---------------------------------------------------------------------------

const base64url = (buffer: Buffer | string): string => Buffer.from(buffer).toString('base64url');
const fromBase64url = (value: string): Buffer => Buffer.from(value, 'base64url');

/**
 * The signed offers cursor: base64url(payload).base64url(hmac), signature
 * domain "plugin-market/catalog-cursor/v1\x00" + payload, key >= 32 bytes.
 */
export class SignedCursorCodec {
  constructor(private readonly key: Buffer) {
    if (key.length < 32) throw new Error('signed cursor key must be at least 32 bytes');
  }
  encode(payload: Record<string, unknown>): string {
    const encoded = base64url(JSON.stringify(payload));
    const signature = createHmac('sha256', this.key)
      .update(`plugin-market/catalog-cursor/v1\x00${encoded}`)
      .digest();
    return `${encoded}.${base64url(signature)}`;
  }
  decode(cursor: string): Record<string, unknown> {
    const parts = cursor.split('.');
    if (parts.length !== 2) throw marketFail.cursor();
    const encoded = parts[0]!;
    const signature = createHmac('sha256', this.key)
      .update(`plugin-market/catalog-cursor/v1\x00${encoded}`)
      .digest();
    if (
      signature.length !== fromBase64url(parts[1]!).length ||
      !signature.equals(fromBase64url(parts[1]!))
    ) {
      throw marketFail.cursor();
    }
    try {
      const parsed = JSON.parse(fromBase64url(encoded).toString('utf8')) as unknown;
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw marketFail.cursor();
      }
      return parsed as Record<string, unknown>;
    } catch {
      throw marketFail.cursor();
    }
  }
}

/** The unsigned enterprise-catalog cursor (JSON envelope, base64url). */
export const PlainCursor = {
  encode(payload: Record<string, unknown>): string {
    return base64url(JSON.stringify(payload));
  },
  decode(cursor: string): Record<string, unknown> {
    try {
      const parsed = JSON.parse(fromBase64url(cursor).toString('utf8')) as unknown;
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('not an object');
      }
      return parsed as Record<string, unknown>;
    } catch {
      throw marketFail.cursor();
    }
  }
};

// ---------------------------------------------------------------------------
// query/body parsing helpers (legacy queryAllowed + DecodeJSON semantics)
// ---------------------------------------------------------------------------

export function allowedQuery(
  request: FastifyRequest,
  allowed: readonly string[]
): Record<string, string> {
  const raw = request.query as Record<string, string | string[] | undefined>;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if ((!allowed.includes(key) && key !== 'tenantId') || Array.isArray(value)) {
      throw marketFail.invalid('Query parameters are invalid.');
    }
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** The unchanged client sends a tenant hint; it cannot widen the session's data scope. */
export function assertTenantContext(request: FastifyRequest, tenantId: string): void {
  const supplied = (request.query as Record<string, unknown>)['tenantId'];
  if (supplied !== undefined && supplied !== tenantId) throw marketFail.denied();
}

export function parsePageSize(raw: string | undefined, fallback: number, max = 200): number {
  if (raw === undefined || raw === '') return fallback;
  if (!/^[0-9]+$/.test(raw)) {
    throw new MarketError(400, 'plugin_market_invalid_request', 'Catalog page size is invalid.');
  }
  const parsed = Number(raw);
  if (parsed < 1 || parsed > max) {
    throw new MarketError(400, 'plugin_market_invalid_request', 'Catalog page size is invalid.');
  }
  return parsed;
}

export function requireString(value: unknown, message: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw marketFail.invalid(message);
  return value.trim();
}

/** Legacy single-value JSON reader for small command bodies. */
export function readJsonObjectBody(request: FastifyRequest): Record<string, unknown> {
  const body = request.body;
  if (body === undefined || body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw marketFail.invalid('A JSON request body is required.');
  }
  return body as Record<string, unknown>;
}

export function idempotencyKey(request: FastifyRequest): string {
  const header = request.headers['idempotency-key'];
  const value = (Array.isArray(header) ? header[0] : header) ?? '';
  if (value.trim() === '' || value.length > 256) throw marketFail.idempotency();
  return value.trim();
}
