import { z } from 'zod';
import {
  providerAppViewSchema,
  type AuthStep,
  type HostFacts,
  type ProviderAppView
} from '@keeco/contracts';
import {
  AuthMethodError,
  confidentialAppsSupported,
  EgressError,
  type AttemptHandle,
  type AuthMethodDefinition,
  type ProviderDefinition
} from '@keeco/connections';
import { exchangeFeishuAppToken } from './app-token.js';
import { FEISHU_TOKEN_URL } from './oauth.js';

const tenantScope = 'tenant:tenant:readonly';
const tokenOrigin = 'https://accounts.feishu.cn';
const confirmInput = z.strictObject({ kind: z.literal('confirm') });
const scopesSchema = z
  .array(
    z
      .string()
      .min(1)
      .max(256)
      .regex(/^[A-Za-z0-9_.:-]+$/)
  )
  .min(1)
  .max(256);
const failure = (code: string, message: string) => new AuthMethodError(code, message);
function appAllowed(provider: ProviderDefinition, app: ProviderAppView | null): boolean {
  return (
    provider.id === 'feishu' &&
    provider.authMethods.includes('client-credentials') &&
    provider.endpoints.token === FEISHU_TOKEN_URL &&
    provider.endpoints.origins.includes(tokenOrigin) &&
    providerAppViewSchema.safeParse(app).success &&
    app?.providerId === 'feishu' &&
    app.status === 'active' &&
    app.clientType === 'confidential'
  );
}
function snapshot(attempt: AttemptHandle) {
  // Old engines cannot supply the original lifetime. Never manufacture a signal.
  if (!('signal' in attempt) || !(attempt.signal instanceof AbortSignal))
    throw failure('feishu_app_attempt_unavailable', '当前授权宿主尚不支持应用身份授权。');
  const signal = attempt.signal;
  signal.throwIfAborted();
  if (
    !appAllowed(attempt.provider, attempt.app) ||
    !attempt.fetch.boundOrigins.includes(tokenOrigin)
  )
    throw failure(
      'feishu_app_attempt_unavailable',
      '需要已登记且启用的飞书机密应用和正式令牌端点。'
    );
  const parsed = scopesSchema.safeParse(attempt.requestedScopes);
  if (
    !parsed.success ||
    !parsed.data.includes(tenantScope) ||
    parsed.data.some((scope) => !Object.hasOwn(attempt.provider.scopes, scope))
  )
    throw failure(
      'feishu_app_scope_required',
      '请明确申请读取所属企业信息权限（tenant:tenant:readonly）及本次需要的应用权限。'
    );
  const selected = providerAppViewSchema.parse(attempt.app);
  const requestedScopes = [...new Set(parsed.data)];
  const fetch = attempt.fetch;
  const fingerprint = () =>
    JSON.stringify({
      app: attempt.app,
      scopes: attempt.requestedScopes,
      provider: attempt.provider.id,
      methods: attempt.provider.authMethods,
      token: attempt.provider.endpoints.token,
      origins: attempt.provider.endpoints.origins
    });
  const original = fingerprint();
  return {
    app: selected,
    signal,
    fetch,
    requestedScopes,
    check() {
      signal.throwIfAborted();
      if (
        attempt.signal !== signal ||
        attempt.fetch !== fetch ||
        fingerprint() !== original ||
        !appAllowed(attempt.provider, attempt.app)
      )
        throw failure('feishu_app_attempt_changed', '授权期间应用或权限发生变化，请重新发起授权。');
    }
  };
}
function confirmation(state: ReturnType<typeof snapshot>): Extract<AuthStep, { kind: 'confirm' }> {
  return {
    kind: 'confirm',
    title: '授权飞书应用身份',
    description: `应用 ${state.app.clientId} 将以应用身份访问其所属飞书企业，申请本次列出的 ${state.requestedScopes.length} 项权限（包括 ${tenantScope}）。请确认该应用已开通并发布这些权限；实际授权以飞书返回结果为准。`
  };
}

/** Feishu client-credentials authentication method for original Cordis registration.
 * The provider app and its secret must come from the existing attempt authority.
 * KeeCo personal/enterprise/product is ownership, not Feishu Custom/Store type.
 * The official client_credentials endpoint supports Custom Apps; its actual
 * success/refusal determines applicability. This module does not infer app type,
 * tenant identity or a resource grant. The engine must resolve the app's tenant
 * facts with the same token and commit under its original attempt/app fences.
 * Host availability is checked by the engine; the engine owns gateway settle.
 */
export function createFeishuAppAuthMethod(): AuthMethodDefinition {
  return {
    id: 'client-credentials',
    available(provider: ProviderDefinition, app: ProviderAppView | null, host: HostFacts) {
      return confidentialAppsSupported(host) && appAllowed(provider, app);
    },
    async begin(attempt) {
      return confirmation(snapshot(attempt));
    },
    async continue(attempt, input) {
      if (!confirmInput.safeParse(input).success || attempt.step?.kind !== 'confirm')
        throw failure('feishu_app_confirmation_required', '请确认本次应用身份及请求权限后继续。');
      const state = snapshot(attempt);
      const expected = confirmation(state);
      if (
        attempt.step.title !== expected.title ||
        attempt.step.description !== expected.description
      )
        throw failure('feishu_app_confirmation_required', '应用或请求权限已变化，请重新确认授权。');
      let clientSecret: unknown;
      try {
        clientSecret = await attempt.getSecret('client_secret');
      } catch (error) {
        if (error instanceof EgressError && error.code === 'egress_audit_failed')
          throw new EgressError('egress_audit_failed', '授权审计未能完成。');
        state.signal.throwIfAborted();
        throw failure(
          'feishu_app_secret_unavailable',
          '无法读取当前应用凭据，请检查应用配置后重试。'
        );
      }
      state.check();
      if (typeof clientSecret !== 'string' || !clientSecret.trim())
        throw failure(
          'feishu_app_secret_unavailable',
          '无法读取当前应用凭据，请检查应用配置后重试。'
        );
      const result = await exchangeFeishuAppToken({
        app: { clientId: state.app.clientId, clientSecret },
        requestedScopes: state.requestedScopes,
        fetch: state.fetch,
        signal: state.signal
      });
      state.check();
      if (!result.grantedScopes.includes(tenantScope))
        throw failure(
          'feishu_app_scope_required',
          '飞书未授予读取所属企业信息权限（tenant:tenant:readonly），无法完成应用身份授权。'
        );
      return {
        kind: 'completed',
        credential: result.credential,
        grantedScopes: [...result.grantedScopes],
        expiresAt: result.expiresAt
      };
    }
  };
}
