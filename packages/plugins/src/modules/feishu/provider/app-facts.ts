import { z } from 'zod';
import { ConnectionInvokeError, EgressError, type AuthorizedFetch } from '@keeco/connections';

const origin = 'https://open.feishu.cn';
const identifier = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[A-Za-z0-9_-]+$/);
const scopeName = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[\x21\x23-\x5b\x5d-\x7e]+$/);
const statuses = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);

/** Already-proven token/client binding from the original authentication owner.
 * These inputs are not proof by themselves and must never come from request
 * parameters. fetch injects that same token and performs final authorization.
 * Caller owns capability settlement/close; this module owns response bodies only.
 */
export interface FeishuAppFactsInput {
  readonly fetch: AuthorizedFetch;
  readonly clientId: string;
  readonly grantedScopes: readonly string[];
  readonly signal: AbortSignal;
}
export class FeishuAppFactsError extends Error {
  constructor(
    readonly code:
      | 'feishu_app_facts_scope_required'
      | 'feishu_app_facts_invalid'
      | 'feishu_app_facts_unavailable'
  ) {
    super(
      code === 'feishu_app_facts_scope_required'
        ? '读取飞书应用事实所需的权限尚未取得。'
        : '未取得有效的飞书应用事实。'
    );
    this.name = 'FeishuAppFactsError';
  }
}
const invalid = () => new FeishuAppFactsError('feishu_app_facts_invalid');
const unavailable = () => new FeishuAppFactsError('feishu_app_facts_unavailable');

function context(input: FeishuAppFactsInput, requiredScope?: string) {
  input.signal.throwIfAborted();
  const parsed = z
    .object({ clientId: identifier, grantedScopes: z.array(scopeName).max(10_000) })
    .safeParse({ clientId: input.clientId, grantedScopes: input.grantedScopes });
  if (
    !parsed.success ||
    typeof input.fetch !== 'function' ||
    !input.fetch.boundOrigins.includes(origin)
  )
    throw invalid();
  if (requiredScope && !parsed.data.grantedScopes.includes(requiredScope))
    throw new FeishuAppFactsError('feishu_app_facts_scope_required');
  return {
    ...parsed.data,
    fetch: input.fetch,
    signal: input.signal,
    remainingBytes: 2 * 1024 * 1024
  };
}
type ReadContext = ReturnType<typeof context>;

const publicEgressCode = z.enum([
  'egress_origin_refused',
  'egress_redirect_refused',
  'egress_data_class_refused',
  'egress_request_failed',
  'egress_audit_failed'
]);
const publicAuthorityCode = z.enum([
  'connector_unknown',
  'operation_unknown',
  'connector_operation_updated',
  'connector_canceled',
  'host_unsupported',
  'provider_missing',
  'connection_required',
  'connection_forbidden',
  'connection_reauth',
  'connection_scope',
  'connection_expired',
  'authorization_refused',
  'authorization_offline',
  'connector_invocation_failed'
]);

async function guarded<T>(state: ReadContext, work: () => Promise<T>): Promise<T> {
  try {
    const result = await work();
    state.signal.throwIfAborted();
    return result;
  } catch (error) {
    // The gateway owns required audit. A concurrent cancellation cannot erase it.
    if (error instanceof EgressError && error.code === 'egress_audit_failed')
      throw new EgressError('egress_audit_failed', '出站审计暂不可用');
    state.signal.throwIfAborted();
    if (error instanceof FeishuAppFactsError) throw error;
    // Credential sources can throw structured errors through the gateway. Their
    // class does not make upstream text, extra properties or causes public-safe.
    if (error instanceof EgressError) {
      const code = publicEgressCode.safeParse(error.code);
      if (code.success) throw new EgressError(code.data, '飞书应用事实读取请求未能完成。');
    }
    if (error instanceof ConnectionInvokeError) {
      const code = publicAuthorityCode.safeParse(error.code);
      if (code.success) {
        const status =
          Number.isInteger(error.status) && error.status! >= 400 && error.status! <= 599
            ? error.status
            : undefined;
        throw new ConnectionInvokeError(code.data, '当前飞书应用事实读取授权不可用。', status);
      }
    }
    if (error instanceof z.ZodError || error instanceof SyntaxError || error instanceof TypeError)
      throw invalid();
    throw unavailable();
  }
}

async function data(state: ReadContext, path: string): Promise<unknown> {
  state.signal.throwIfAborted();
  const response = await state.fetch(origin + path, {
    method: 'GET',
    signal: state.signal,
    headers: { accept: 'application/json' },
    redirect: 'manual'
  });
  if (state.signal.aborted || response.status !== 200) {
    await response.body?.cancel().catch(() => undefined);
    state.signal.throwIfAborted();
    throw unavailable();
  }
  const reader = response.body?.getReader();
  if (!reader) throw invalid();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '';
  const abort = () => {
    void reader.cancel().catch(() => undefined);
  };
  state.signal.addEventListener('abort', abort, { once: true });
  try {
    state.signal.throwIfAborted();
    for (;;) {
      const chunk = await reader.read();
      state.signal.throwIfAborted();
      if (chunk.done) break;
      state.remainingBytes -= chunk.value.byteLength;
      if (state.remainingBytes < 0) throw invalid();
      text += decoder.decode(chunk.value, { stream: true });
    }
    return z
      .object({ code: z.literal(0), data: z.unknown() })
      .parse(JSON.parse(text + decoder.decode())).data;
  } finally {
    state.signal.removeEventListener('abort', abort);
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** GET tenant/v2/tenant/query; tenant:tenant:readonly is required.
 * https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/tenant-v2/tenant/query
 * clientId is the caller's proven binding, not a tenant endpoint response field.
 */
export async function readFeishuTenant(input: FeishuAppFactsInput) {
  const state = context(input, 'tenant:tenant:readonly');
  return guarded(state, async () => {
    const result = z
      .object({
        tenant: z.object({
          tenant_key: identifier,
          name: z.string().min(1).max(1000),
          display_id: z.string().min(1).max(256)
        })
      })
      .parse(await data(state, '/open-apis/tenant/v2/tenant/query')).tenant;
    return {
      clientId: state.clientId,
      tenantKey: result.tenant_key,
      name: result.name,
      displayId: result.display_id
    };
  });
}

/** GET application/v6/scopes needs a tenant token but no additional scope.
 * https://open.feishu.cn/document/application-v6/scope/list
 * Platform grant observations never add to tokenGrantedScopes. Neither list is
 * a KeeCo domain/resource grant. Missing observations are not implied grants.
 */
export async function readFeishuGrantedScopes(input: FeishuAppFactsInput) {
  const state = context(input);
  return guarded(state, async () => {
    const result = z
      .object({
        scopes: z
          .array(
            z.object({
              scope_name: scopeName,
              // Newer responses distinguish the user and tenant lanes. The
              // documented legacy response omits this field: never infer it.
              scope_type: z.enum(['user', 'tenant']).optional(),
              grant_status: z.union([z.literal(1), z.literal(2)])
            })
          )
          .max(10_000)
      })
      .parse(await data(state, '/open-apis/application/v6/scopes'));
    if (
      new Set(result.scopes.map((entry) => `${entry.scope_type ?? 'unknown'}:${entry.scope_name}`))
        .size !== result.scopes.length
    )
      throw invalid();
    return {
      clientId: state.clientId,
      tokenGrantedScopes: [...state.grantedScopes],
      scopeStatuses: result.scopes.map((entry) => ({
        scopeName: entry.scope_name,
        ...(entry.scope_type ? { scopeType: entry.scope_type } : {}),
        grantStatus: entry.grant_status
      }))
    };
  });
}

/** Read only this app, then only its reported online version.
 * https://open.feishu.cn/document/server-docs/application-v6/application/get
 * https://open.feishu.cn/document/server-docs/application-v6/application/get-2
 * The self-management scope is explicit; no implicit cross-app admin authority.
 * status/sceneType remain provider facts, not a fabricated enabled flag. The two
 * reads are observations, not an atomic snapshot or a future execution grant.
 */
export async function readFeishuPublishedApplication(input: FeishuAppFactsInput) {
  const state = context(input, 'application:application:self_manage');
  return guarded(state, async () => {
    const application = z
      .object({
        app: z.object({
          app_id: identifier,
          status: statuses,
          scene_type: statuses,
          online_version_id: z.union([z.literal(''), identifier])
        })
      })
      .parse(await data(state, '/open-apis/application/v6/applications/me?lang=zh_cn')).app;
    if (application.app_id !== state.clientId) throw invalid();
    const base = {
      clientId: state.clientId,
      status: application.status,
      sceneType: application.scene_type
    };
    if (!application.online_version_id) return { ...base, publishedVersion: null };
    const version = z
      .object({
        app_version: z.object({
          app_id: identifier,
          version_id: identifier,
          version: z.string().min(1).max(256),
          status: z.literal(1),
          publish_time: z.string().regex(/^(0|[1-9]\d{0,15})$/),
          scopes: z
            .array(
              z.object({
                scope: scopeName,
                token_types: z
                  .array(z.enum(['user', 'tenant']))
                  .min(1)
                  .max(2)
              })
            )
            .max(10_000)
        })
      })
      .parse(
        await data(
          state,
          '/open-apis/application/v6/applications/me/app_versions/' +
            encodeURIComponent(application.online_version_id) +
            '?lang=zh_cn'
        )
      ).app_version;
    if (
      version.app_id !== state.clientId ||
      version.version_id !== application.online_version_id ||
      new Set(version.scopes.map((entry) => entry.scope)).size !== version.scopes.length
    )
      throw invalid();
    return {
      ...base,
      publishedVersion: {
        versionId: version.version_id,
        version: version.version,
        status: version.status,
        publishTime: version.publish_time,
        scopes: version.scopes.map((entry) => ({
          scope: entry.scope,
          tokenTypes: entry.token_types
        }))
      }
    };
  });
}
