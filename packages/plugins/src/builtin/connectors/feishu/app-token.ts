import { z } from 'zod';
import { AuthMethodError, EgressError, type AuthorizedFetch } from '@keeco/connections';
import { FEISHU_TOKEN_URL } from './oauth.js';

const scopeName = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[A-Za-z0-9_.:-]+$/);
const inputSchema = z.strictObject({
  app: z.strictObject({
    clientId: z
      .string()
      .min(1)
      .max(200)
      .regex(/^[A-Za-z0-9_-]+$/),
    clientSecret: z
      .string()
      .min(1)
      .max(8192)
      .refine((value) => value.trim().length > 0)
  }),
  requestedScopes: z.array(scopeName).min(1).max(256)
});
const responseSchema = z.object({
  code: z.literal(0),
  error: z.undefined().optional(),
  access_token: z
    .string()
    .min(1)
    .max(64 * 1024)
    .regex(/^[A-Za-z0-9._~+/-]+=*$/),
  token_type: z.literal('Bearer'),
  expires_in: z.number().int().positive().max(7200),
  scope: z
    .string()
    .max(64 * 1024)
    .optional()
});
const invalid = () =>
  new AuthMethodError(
    'feishu_app_token_response_invalid',
    '飞书应用身份令牌响应无效，请重新授权。'
  );
function platformFailure(code: unknown): AuthMethodError {
  if (code === 20068)
    return new AuthMethodError('feishu_app_scope_rejected', '应用尚未开通所需的应用身份权限。');
  if (code === 20069)
    return new AuthMethodError('feishu_app_inactive', '应用版本尚未发布或未被企业管理员启用。');
  if (code === 20009)
    return new AuthMethodError('feishu_app_not_installed', '目标租户尚未安装该应用。');
  if ([20002, 20048, 20130, 20140].includes(Number(code)))
    return new AuthMethodError(
      'feishu_app_credentials_rejected',
      '应用凭据或认证方式无效，请检查应用配置。'
    );
  return new AuthMethodError(
    'feishu_app_token_unavailable',
    '飞书应用身份授权暂不可用，请稍后重试。',
    true
  );
}
async function json(response: Response, signal: AbortSignal): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw invalid();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let remaining = 256 * 1024,
    text = '';
  const abort = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    for (;;) {
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) break;
      remaining -= chunk.value.byteLength;
      if (remaining < 0) throw invalid();
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode()) as unknown;
  } finally {
    signal.removeEventListener('abort', abort);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
export interface FeishuAppTokenExchange {
  readonly fetch: AuthorizedFetch;
  /** From the existing provider-app secret authority; never caller/UI configuration. */
  readonly app: { readonly clientId: string; readonly clientSecret: string };
  readonly requestedScopes: readonly string[];
  readonly signal: AbortSignal;
  readonly now?: () => number;
}
export interface FeishuAppTokenResult {
  readonly credential: { readonly token: string };
  readonly grantedScopes: readonly string[];
  readonly expiresAt: string;
}

/** Unregistered authentication protocol, for Feishu self-built applications.
 * Official OAuth Client Credentials (2026-10 update):
 * https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/authentication-management/access-token/tenant_access_token
 * The auth engine owns the attempt/host policy, app secret, authority/expiry fence,
 * persistence, cancellation and gateway settlement. Pass its existing fetch with
 * authentication activity, refresh:false and manual redirects. This function does
 * not publish a connection, invent a tenant/subject, inspect JWT claims, authorize
 * resources or save app secrets. Tenant and published-version facts are separate.
 * Reacquisition must use the original refresh lease/CAS and preserve app identity.
 */
export async function exchangeFeishuAppToken(
  options: FeishuAppTokenExchange
): Promise<FeishuAppTokenResult> {
  const signal = options.signal;
  signal.throwIfAborted();
  const parsed = inputSchema.safeParse({
    app: options.app,
    requestedScopes: options.requestedScopes
  });
  const now = options.now ?? Date.now;
  const startedAt = now();
  if (
    !parsed.success ||
    !Number.isSafeInteger(startedAt) ||
    startedAt < 0 ||
    !Number.isFinite(new Date(startedAt).getTime())
  )
    throw new AuthMethodError('feishu_app_token_input_invalid', '应用身份授权参数无效。');
  // Empty/omitted request scope would obtain ALL enabled app scopes. Never do so.
  const requestedScopes = [...new Set(parsed.data.requestedScopes)];
  const request = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: parsed.data.app.clientId,
    client_secret: parsed.data.app.clientSecret,
    scope: requestedScopes.join(' ')
  });
  try {
    signal.throwIfAborted();
    const response = await options.fetch(FEISHU_TOKEN_URL, {
      method: 'POST',
      signal: signal,
      redirect: 'manual',
      headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body: request.toString()
    });
    const raw = await json(response, signal);
    signal.throwIfAborted();
    const envelope = z.object({ code: z.number().int().optional() }).safeParse(raw);
    if (
      response.status !== 200 ||
      (envelope.success && envelope.data.code !== undefined && envelope.data.code !== 0)
    )
      throw platformFailure(envelope.success ? envelope.data.code : undefined);
    const token = responseSchema.safeParse(raw);
    if (!token.success) throw invalid();
    const scopes =
      token.data.scope === undefined || token.data.scope === ''
        ? []
        : token.data.scope.split(' ').filter(Boolean);
    if (
      scopes.some(
        (scope) => !scopeName.safeParse(scope).success || !requestedScopes.includes(scope)
      )
    )
      throw invalid();
    const expiresAt = startedAt + token.data.expires_in * 1000;
    if (!Number.isFinite(new Date(expiresAt).getTime())) throw invalid();
    const completedAt = now();
    if (!Number.isSafeInteger(completedAt) || completedAt < 0) throw invalid();
    if (expiresAt <= completedAt)
      throw new AuthMethodError('feishu_app_token_expired', '应用身份令牌已过期，请重新授权。');
    return {
      credential: { token: token.data.access_token },
      grantedScopes: [...new Set(scopes)],
      expiresAt: new Date(expiresAt).toISOString()
    };
  } catch (error) {
    if (error instanceof EgressError && error.code === 'egress_audit_failed') throw error;
    signal.throwIfAborted();
    if (error instanceof AuthMethodError || error instanceof EgressError) throw error;
    // Do not attach upstream diagnostics, request bodies or token responses.
    throw invalid();
  }
}
