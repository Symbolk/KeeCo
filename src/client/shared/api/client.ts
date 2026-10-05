import { CLIENT_APP_HEADER, getClientApp, type ClientApp } from './clientApp';
import { ApiError, readErrorMessage } from './errors';
import { classifyAuthChallenge, markSessionAbsent, requestAuthChallenge } from './session';
import { getActiveTenantScope } from './tenantScope';

export const TENANT_CONTEXT_QUERY = 'tenantId';

/**
 * Typed fetch client for the platform control-plane. Every backend handler
 * returns JSON; list endpoints are wrapped as `{"data": [...]}` and single
 * resources are returned bare (see backend/internal/app/<domain>/handler.go). The
 * client unwraps neither here — callers do so via the resource endpoint
 * helpers so the wire shape stays explicit.
 */

export interface RequestOptions extends Omit<RequestInit, 'body' | 'method'> {
  /** JSON-serializable request body; sent as application/json. */
  body?: unknown;
  rawBody?: BodyInit;
  /** Query parameters, appended to the path. */
  query?: Record<string, string | number | boolean | string[] | undefined | null>;
  /**
   * Skip the Authorization header (login is the only unauthenticated call).
   * Defaults to false — every other call carries the session token.
   */
  unauthenticated?: boolean;
  /**
   * When true, a 401 does not clear the session token. Used by /me probes
   * during bootstrap so an expired token doesn't wipe a half-initialized
   * session before the caller can react.
   */
  tolerate401?: boolean;
  /** Override the SPA identity for a single request without changing app state. */
  clientApp?: ClientApp;
  /** HTTP method. Control-plane commands default to POST; semantic reads use GET. */
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
}

/** Requests stay on the current origin; Edge and the development proxy own routing. */
export function apiBaseUrl(): string {
  return '';
}

export function apiURL(
  path: string,
  query?: RequestOptions['query'],
  tenantScope?: string | null
): string {
  const separator = path.indexOf('?');
  if (separator >= 0) {
    throw new ApiError(500, `POST API 路径不得内嵌查询参数: ${path}`, {
      code: 'embedded_post_api_query',
      path
    });
  }
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const item of value) params.append(key, item);
      continue;
    }
    params.set(key, String(value));
  }
  if (tenantScope && path.startsWith('/api/v1/')) {
    params.set(TENANT_CONTEXT_QUERY, tenantScope);
  }
  const encoded = params.toString();
  return `${apiBaseUrl()}${path}${encoded ? `?${encoded}` : ''}`;
}

async function parseBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * Core request. Throws ApiError on any non-2xx response or network failure;
 * resolves to the parsed JSON body (typed by the caller) on success.
 */
export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const res = await apiResponse(path, options);
  if (!res.ok) throw await apiErrorFromResponse(res);

  return (await parseBody(res)) as T;
}

/** Normalize a non-success response without assuming JSON or consuming a live SSE body. */
export async function apiErrorFromResponse(res: Response): Promise<ApiError> {
  const parsed = await parseBody(res);
  const fallback = publicHTTPErrorMessage(res.status, res.statusText);
  const message = shouldHideResponseBody(res.status, parsed)
    ? fallback
    : readErrorMessage(parsed, fallback);
  return new ApiError(res.status, message, parsed, {
    gatewayCode: res.headers.get('X-TL-Error-Code') ?? undefined,
    requestId: res.headers.get('X-Request-ID') ?? undefined
  });
}

function publicHTTPErrorMessage(status: number, statusText: string): string {
  if (status === 502 || status === 503 || status === 504) {
    return '服务暂时不可用，请稍后重试';
  }
  if (status >= 500) {
    return '服务暂时异常，请稍后重试';
  }
  return statusText || `请求失败 (${status})`;
}

function shouldHideResponseBody(status: number, body: unknown): boolean {
  if (status >= 500 && body && typeof body === 'object') {
    const problem = body as Record<string, unknown>;
    const error = typeof problem.error === 'string' ? problem.error : '';
    if (problem.code === 'internal_error' || /\[internal_error\]/i.test(error)) {
      return true;
    }
  }
  if (typeof body !== 'string') return false;
  // Reverse proxies and application servers commonly return HTML or plaintext
  // diagnostics for infrastructure failures. Keep that payload on ApiError.body
  // for diagnostics, but never promote it to user-visible copy.
  return status >= 500 || /<\s*(?:!doctype|html|head|body|title|h1)\b/i.test(body);
}

/** Issue an authenticated API request while leaving the response body available for streaming. */
export async function apiResponse(path: string, options: RequestOptions = {}): Promise<Response> {
  const {
    body,
    rawBody,
    query,
    unauthenticated,
    tolerate401,
    clientApp,
    method,
    headers,
    ...rest
  } = options;

  const init: RequestInit = {
    ...rest,
    method: method ?? (body !== undefined || rawBody !== undefined ? 'POST' : 'GET'),
    // Control-plane responses are user/session scoped. Bypass the browser HTTP
    // cache so a previously cached permanent redirect cannot strand auth
    // bootstrap requests after the local development origin is restarted.
    cache: rest.cache ?? 'no-store',
    credentials: rest.credentials ?? 'include',
    headers: {
      Accept: 'application/json',
      // Always declare which SPA owns this request so the API mints/reads the
      // matching session cookie (admin vs employee stay isolated).
      [CLIENT_APP_HEADER]: clientApp ?? getClientApp(),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers
    }
  };

  let tenantScope: string | null = null;
  if (!unauthenticated) {
    // The session token is in an HttpOnly cookie attached automatically via
    // credentials:'include'; no Authorization header is set here. API keys
    // (gateway tokens) are still sent as Bearer by the gateway client.
    tenantScope = getActiveTenantScope();
  }

  if (body !== undefined) {
    init.body = JSON.stringify(body);
  } else if (rawBody !== undefined) {
    init.body = rawBody;
  }

  const scopedQuery = { ...query };
  if (method === 'GET' && tenantScope && scopedQuery[TENANT_CONTEXT_QUERY] == null) {
    scopedQuery[TENANT_CONTEXT_QUERY] = tenantScope;
  }
  const requestURL = apiURL(path, scopedQuery, tenantScope);
  let res: Response;
  try {
    res = await fetch(requestURL, init);
  } catch {
    throw new ApiError(0, '网络请求失败，请检查后端服务是否可用', undefined);
  }

  await observeUnauthorized(res, { tolerate401, unauthenticated });
  return res;
}

async function observeUnauthorized(
  res: Response,
  options: Pick<RequestOptions, 'tolerate401' | 'unauthenticated'>
): Promise<void> {
  if (res.status !== 401 || options.tolerate401 || options.unauthenticated) return;
  const parsed = await parseBody(res.clone());
  if (isMissingTenantContext(parsed)) return;
  const reason = classifyAuthChallenge();
  markSessionAbsent();
  requestAuthChallenge(reason);
}

function isMissingTenantContext(body: unknown): boolean {
  return Boolean(
    body &&
    typeof body === 'object' &&
    'error' in body &&
    (body as Record<string, unknown>).error === 'tenant context required'
  );
}

/** Native GET resource read. */
export const apiQuery = <T>(path: string, options?: Omit<RequestOptions, 'body' | 'method'>) =>
  apiRequest<T>(path, { ...options, method: 'GET' });

/** Semantic, cache-safe resource read backed by native GET. */
export const apiGet = <T>(path: string, options?: Omit<RequestOptions, 'body' | 'method'>) =>
  apiRequest<T>(path, { ...options, method: 'GET' });

/** Create/action command helper backed by native POST. */
export const apiCommand = <T>(
  path: string,
  body?: unknown,
  options?: Omit<RequestOptions, 'body'>
) => apiRequest<T>(path, { ...options, method: 'POST', body });

/** Partial-update helper backed by native POST /update. */
export const apiUpdate = <T>(
  path: string,
  body?: unknown,
  options?: Omit<RequestOptions, 'body'>
) => apiRequest<T>(path, { ...options, method: 'POST', body });

/** Replacement/upsert helper backed by native POST /upsert. */
export const apiUpsert = <T>(
  path: string,
  body?: unknown,
  options?: Omit<RequestOptions, 'body'>
) => apiRequest<T>(path, { ...options, method: 'POST', body });

/** Removal helper backed by native POST /delete. */
export const apiRemove = <T>(path: string, options?: Omit<RequestOptions, 'body'>) =>
  apiRequest<T>(path, { ...options, method: 'POST' });
