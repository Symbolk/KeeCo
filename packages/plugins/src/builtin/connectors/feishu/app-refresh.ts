import { z } from 'zod';
import {
  EgressError,
  type AuthorizedFetch,
  type ProviderDefinitionHooks
} from '@keeco/connections';
import { exchangeFeishuAppToken } from './app-token.js';
import { readFeishuTenant } from './app-facts.js';

const tenantScope = 'tenant:tenant:readonly';
const tenantUrl = 'https://open.feishu.cn/open-apis/tenant/v2/tenant/query';
const identifier = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/);
const original = z.object({
  authMethod: z.literal('client-credentials'),
  connectionId: z.string().min(1),
  providerAppId: z.string().min(1),
  app: z.object({
    clientId: identifier,
    clientSecret: z
      .string()
      .min(1)
      .max(8192)
      .refine((value) => value.trim().length > 0)
  }),
  grantedScopes: z
    .array(
      z
        .string()
        .min(1)
        .max(256)
        .regex(/^[A-Za-z0-9_.:-]+$/)
    )
    .min(1)
    .max(256),
  credential: z.object({
    token: z
      .string()
      .min(1)
      .max(64 * 1024),
    subject: z.string().min(1).max(204),
    tenant: identifier,
    label: z
      .string()
      .min(1)
      .max(500)
      .refine(
        (value) =>
          value.trim().length > 0 &&
          [...value].every(
            (character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127
          )
      ),
    identity: z.strictObject({
      kind: z.literal('app'),
      clientId: identifier,
      tenantKey: identifier
    })
  })
});

/** Application renewal only. The shared refresh owner supplies the authoritative
 * method/app binding, original lifetime and capability, and owns lease/CAS,
 * settlement and persistence. This helper never saves credentials or returns a
 * capability. No user refresh-token flow or identity migration is permitted.
 */
export const refreshFeishuAppCredential: NonNullable<ProviderDefinitionHooks['refresh']> = async (
  input
) => {
  const signal = input.signal;
  signal.throwIfAborted();
  const fetch = input.fetch;
  const parsed = original.safeParse(input);
  if (
    !parsed.success ||
    !fetch.boundOrigins.includes('https://accounts.feishu.cn') ||
    !fetch.boundOrigins.includes('https://open.feishu.cn')
  )
    return { kind: 'unavailable' };
  const { app, credential, grantedScopes } = parsed.data;
  if (
    app.clientId !== credential.identity.clientId ||
    credential.subject !== `app:${app.clientId}` ||
    credential.tenant !== credential.identity.tenantKey ||
    !grantedScopes.includes(tenantScope)
  )
    return { kind: 'unavailable' };
  try {
    const refreshed = await exchangeFeishuAppToken({
      fetch,
      app,
      requestedScopes: grantedScopes,
      signal
    });
    signal.throwIfAborted();
    if (!refreshed.grantedScopes.includes(tenantScope)) return { kind: 'unavailable' };
    // The original refresh capability deliberately injects no current token.
    // This private wrapper adds only the newly exchanged token to one fixed GET;
    // final credential authorization and transport still belong to that gateway.
    const tenantFetch: AuthorizedFetch = Object.assign(
      async (url: string | URL | Request, init?: RequestInit) => {
        signal.throwIfAborted();
        const request = new Request(url, init);
        if (request.url !== tenantUrl || request.method !== 'GET' || request.body !== null)
          throw new Error('feishu_app_refresh_request_invalid');
        const headers = new Headers(request.headers);
        headers.set('authorization', `Bearer ${refreshed.credential.token}`);
        return fetch(tenantUrl, { method: 'GET', headers, signal, redirect: 'manual' });
      },
      { boundOrigins: ['https://open.feishu.cn'] }
    );
    const tenant = await readFeishuTenant({
      fetch: tenantFetch,
      clientId: app.clientId,
      grantedScopes: refreshed.grantedScopes,
      signal
    });
    signal.throwIfAborted();
    if (
      tenant.tenantKey !== credential.identity.tenantKey ||
      Date.parse(refreshed.expiresAt) <= Date.now()
    )
      return { kind: 'unavailable' };
    return {
      kind: 'refreshed',
      credential: {
        token: refreshed.credential.token,
        subject: credential.subject,
        tenant: credential.tenant,
        label: credential.label,
        identity: credential.identity
      },
      grantedScopes: refreshed.grantedScopes,
      expiresAt: refreshed.expiresAt
    };
  } catch (error) {
    if (error instanceof EgressError && error.code === 'egress_audit_failed')
      throw new EgressError('egress_audit_failed', '应用身份续期审计未能完成。');
    signal.throwIfAborted();
    return { kind: 'unavailable' };
  }
};
