import { loginDeviceMetadata } from './login-devices.js';
import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { newEntityId } from '@keeco/ids';
import type { IdentityService } from '@keeco/identity';
import type { SecretsBox } from '@keeco/secrets';
import { readSessionToken } from './session-auth.js';

export interface FeishuOAuthOptions {
  pool: Pool;
  identity: IdentityService | null;
  secrets: SecretsBox | null;
  cookie: { name: string; secure: boolean };
  sessionTtlMs: number;
  rememberMeTtlMs: number;
  fetchImpl?: typeof fetch;
}
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const secretAAD = new TextEncoder().encode('platform-oauth-secret');
const official = (value: string) => {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      url.hostname === 'open.feishu.cn' &&
      !url.username &&
      !url.password &&
      !url.port
    );
  } catch {
    return false;
  }
};
export async function readFeishuLoginConfig(pool: Pool, request: FastifyRequest) {
  let hostname: string;
  try {
    hostname = new URL(`http://${request.hostname}`).hostname.toLowerCase();
  } catch {
    return null;
  }
  const row = (
    await pool.query(
      `SELECT h.id AS host_id,h.hostname,h.display_name,h.password_enabled,h.feishu_enabled,
    o.enabled,o.client_id,o.client_secret_sealed,o.redirect_uri,o.scope,o.auth_url,o.token_url,o.user_info_url
    FROM platform_login_hosts h LEFT JOIN platform_oauth_settings o ON o.host_id=h.id AND o.provider='feishu'
    WHERE h.hostname=$1`,
      [hostname]
    )
  ).rows[0];
  if (!row) return null;
  const authUrl = row.auth_url || 'https://open.feishu.cn/open-apis/authen/v1/authorize';
  const tokenUrl = row.token_url || 'https://open.feishu.cn/open-apis/authen/v2/oauth/token';
  const userInfoUrl = row.user_info_url || 'https://open.feishu.cn/open-apis/authen/v1/user_info';
  let redirectValid = false;
  try {
    const uri = new URL(row.redirect_uri);
    redirectValid =
      uri.hostname === hostname && uri.protocol === 'https:' && !uri.username && !uri.password;
  } catch {
    /* unavailable */
  }
  const ready = Boolean(
    row.feishu_enabled &&
    row.enabled &&
    row.client_id &&
    row.client_secret_sealed &&
    redirectValid &&
    [authUrl, tokenUrl, userInfoUrl].every(official)
  );
  return { ...row, authUrl, tokenUrl, userInfoUrl, ready };
}

/** Browser-bound, expiring, single-use authorization state; original external
 * subject binding is authoritative. No email linking or account creation. */
export function registerFeishuOAuthRoutes(app: FastifyInstance, options: FeishuOAuthOptions): void {
  const browserCookie = `${options.cookie.name}_feishu`;
  const cookieFlags = `Path=/; HttpOnly; SameSite=Lax${options.cookie.secure ? '; Secure' : ''}`;
  const configDigest = (config: NonNullable<Awaited<ReturnType<typeof readFeishuLoginConfig>>>) =>
    digest(
      JSON.stringify([
        config.host_id,
        config.client_id,
        config.client_secret_sealed,
        config.redirect_uri,
        config.authUrl,
        config.tokenUrl,
        config.userInfoUrl
      ])
    );
  const getConfig = (request: FastifyRequest) => readFeishuLoginConfig(options.pool, request);
  app.get('/api/center/v1/auth/feishu/config', async (request, reply) => {
    const config = await getConfig(request);
    return reply.send({ enabled: Boolean(config?.ready && options.secrets && options.identity) });
  });
  app.get('/api/center/v1/auth/feishu/authorize', async (request, reply) => {
    const config = await getConfig(request);
    if (!config?.ready || !options.secrets || !options.identity)
      return reply.code(503).send({ error: { code: 'feishu_disabled' } });
    const state = (request.query as { state?: unknown }).state;
    if (typeof state !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(state))
      return reply.code(400).send({ error: { code: 'oauth_state_invalid' } });
    const browser = randomBytes(32).toString('base64url');
    await options.pool.query('DELETE FROM oauth_login_attempts WHERE expires_at<now()');
    await options.pool.query(
      `INSERT INTO oauth_login_attempts(id,host_id,provider,state_hash,browser_hash,config_digest,expires_at)
      VALUES ($1,$2,'feishu',$3,$4,$5,now()+interval '10 minutes')`,
      [newEntityId(), config.host_id, digest(state), digest(browser), configDigest(config)]
    );
    const url = new URL(config.authUrl);
    url.searchParams.set('client_id', config.client_id);
    url.searchParams.set('redirect_uri', config.redirect_uri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('state', state);
    if (config.scope) url.searchParams.set('scope', config.scope);
    return reply
      .header('set-cookie', `${browserCookie}=${browser}; ${cookieFlags}; Max-Age=600`)
      .redirect(url.toString(), 302);
  });
  app.post('/api/center/v1/auth/feishu/callback', async (request, reply) => {
    const config = await getConfig(request);
    if (!config?.ready || !options.secrets || !options.identity)
      return reply.code(503).send({ error: { code: 'feishu_disabled' } });
    const body = (request.body ?? {}) as {
      authCode?: unknown;
      state?: unknown;
      rememberMe?: boolean;
    };
    const browser = readSessionToken(request.headers.cookie, browserCookie);
    if (
      !browser ||
      typeof body.authCode !== 'string' ||
      !body.authCode ||
      body.authCode.length > 4096 ||
      typeof body.state !== 'string' ||
      !/^[A-Za-z0-9_-]{32,128}$/.test(body.state)
    )
      return reply.code(400).send({ error: { code: 'oauth_state_invalid' } });
    if (request.headers.origin && request.headers.origin !== new URL(config.redirect_uri).origin)
      return reply.code(403).send({ error: { code: 'oauth_origin_invalid' } });
    const consumed = await options.pool.query(
      `UPDATE oauth_login_attempts SET consumed_at=now()
      WHERE provider='feishu' AND host_id=$1 AND state_hash=$2 AND browser_hash=$3 AND config_digest=$4
      AND consumed_at IS NULL AND expires_at>now() RETURNING id`,
      [config.host_id, digest(body.state), digest(browser), configDigest(config)]
    );
    if (consumed.rowCount !== 1)
      return reply.code(400).send({ error: { code: 'oauth_state_invalid' } });
    const call = options.fetchImpl ?? fetch;
    let openId: string;
    let externalOrg: string;
    try {
      const clientSecret = options.secrets.decrypt(config.client_secret_sealed, secretAAD);
      const response = await call(config.tokenUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          grant_type: 'authorization_code',
          client_id: config.client_id,
          client_secret: clientSecret,
          code: body.authCode,
          redirect_uri: config.redirect_uri
        })
      });
      if (!response.ok) throw new Error('exchange');
      const token = (await response.json()) as {
        code?: number;
        access_token?: string;
        data?: { access_token?: string };
      };
      if (token.code !== undefined && token.code !== 0) throw new Error('exchange');
      const accessToken = token.access_token ?? token.data?.access_token;
      if (!accessToken) throw new Error('exchange');
      const userResponse = await call(config.userInfoUrl, {
        headers: { authorization: `Bearer ${accessToken}` },
        redirect: 'error',
        signal: AbortSignal.timeout(15000)
      });
      if (!userResponse.ok) throw new Error('identity');
      const info = (await userResponse.json()) as {
        code?: number;
        data?: { open_id?: string; tenant_key?: string };
      };
      if (info.code !== 0 || !info.data?.open_id) throw new Error('identity');
      openId = info.data.open_id;
      externalOrg = info.data.tenant_key ?? '';
    } catch {
      return reply.code(502).send({
        error: {
          code: 'feishu_exchange_failed',
          message: 'Feishu authentication could not be completed'
        }
      });
    }
    const bindings = (
      await options.pool.query(
        `SELECT identity_user_id,external_org_id FROM identity_external_identities
      WHERE provider='feishu' AND open_id=$1`,
        [openId]
      )
    ).rows;
    if (
      bindings.length !== 1 ||
      (bindings[0].external_org_id && bindings[0].external_org_id !== externalOrg)
    )
      return reply.code(403).send({ error: { code: 'external_identity_unbound' } });
    const minted = await options.identity.mintSessionForUser(
      bindings[0].identity_user_id,
      body.rememberMe === true,
      loginDeviceMetadata(request)
    );
    if (!minted) return reply.code(403).send({ error: { code: 'bound_user_inactive' } });
    const maxAge = Math.floor(
      (body.rememberMe ? options.rememberMeTtlMs : options.sessionTtlMs) / 1000
    );
    return reply
      .header('set-cookie', [
        `${browserCookie}=; ${cookieFlags}; Max-Age=0`,
        `${options.cookie.name}=${minted.sessionToken}; ${cookieFlags}; Max-Age=${maxAge}`
      ])
      .send({
        tenantId: minted.user.tenantId,
        activeSurface: 'app',
        requiresSelection: false,
        candidates: [
          {
            tenantId: minted.user.tenantId,
            tenantName: minted.user.tenantId,
            role: 'member',
            surface: 'app'
          }
        ]
      });
  });
}
