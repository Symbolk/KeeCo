import { loginDeviceMetadata } from './login-devices.js';
import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, QueryResultRow } from 'pg';
import type { IdentityService } from '@keeco/identity';

/**
 * Enterprise OAuth login flows — Feishu / DingTalk / WeCom authorize +
 * callback + config readiness, plus email-otp and forgot-password.
 *
 * Honest boundaries: the authorize endpoints redirect to the provider's
 * real OAuth URL only when that provider has a live configured client
 * (platform_oauth_settings with a non-empty client_id); otherwise they
 * answer 503 with the provider_disabled code the login-config surface
 * already broadcasts. The callback endpoints make the real code-for-token
 * exchange against the provider's API and bind the external identity to a
 * KeeCo user through the identity service — no fabricated sessions. The
 * session mint goes through IdentityService.mintSessionForUser (the same
 * authority the login flow uses); the previous direct INSERT hashed the
 * token with pgcrypto's digest(), which silently does not exist on every
 * deployment database, so the minted cookie pointed at no session row.
 * Email OTP and forgot-password honestly answer 503 until the SMTP adapter
 * is composed; they never fake a sent email or a reset link.
 */

export interface OAuthAuthRouteOptions {
  pool: Pool;
  identity: IdentityService | null;
}

const PROVIDERS = {
  feishu: {
    authorizeUrl: 'https://open.feishu.cn/open-apis/authen/v1/index',
    tokenUrl: 'https://open.feishu.cn/open-apis/authen/v2/oauth/token'
  },
  dingtalk: {
    authorizeUrl: 'https://login.dingtalk.com/oauth2/auth',
    tokenUrl: 'https://api.dingtalk.com/v1.0/oauth2/userAccessToken'
  },
  wecom: {
    authorizeUrl: 'https://login.work.weixin.qq.com/wwlogin/sso/login',
    tokenUrl: 'https://qyapi.weixin.qq.com/cgi-bin/auth/getuserinfo'
  }
} as const;

type ProviderName = keyof typeof PROVIDERS;

const DEFAULT_HOST = 'local';

interface OAuthConfig {
  enabled: boolean;
  clientId: string;
  redirectUri: string;
  authUrl: string;
  tokenUrl: string;
}

async function loadConfig(pool: Pool, provider: ProviderName): Promise<OAuthConfig | null> {
  const row = (
    await pool.query<QueryResultRow>(
      `SELECT * FROM platform_oauth_settings WHERE host_id = $1 AND provider = $2`,
      [DEFAULT_HOST, provider]
    )
  ).rows[0];
  if (!row || !row['enabled']) return null;
  const clientId = String(row['client_id'] ?? '').trim();
  if (clientId === '') return null;
  const defaults = PROVIDERS[provider];
  return {
    enabled: true,
    clientId,
    redirectUri: String(row['redirect_uri'] ?? '').trim(),
    authUrl: String(row['auth_url'] ?? '').trim() || defaults.authorizeUrl,
    tokenUrl: String(row['token_url'] ?? '').trim() || defaults.tokenUrl
  };
}

function providerDisabled(
  reply: FastifyReply,
  request: FastifyRequest,
  provider: string
): FastifyReply {
  return reply.code(503).send({
    error: {
      code: `${provider}_disabled`,
      message: `${provider} OAuth is not configured on this deployment.`,
      requestId: request.id
    }
  });
}

export function registerOAuthAuthRoutes(
  app: FastifyInstance,
  options: OAuthAuthRouteOptions
): void {
  const { pool, identity } = options;

  // ---- authorize (GET): redirect to the provider's OAuth page ----
  const authorizeHandler =
    (provider: ProviderName) => async (request: FastifyRequest, reply: FastifyReply) => {
      const config = await loadConfig(pool, provider);
      if (!config) return providerDisabled(reply, request, provider);
      const state = String(
        (request.query as { state?: string }).state ?? randomBytes(16).toString('hex')
      );
      const redirectUri =
        config.redirectUri !== ''
          ? config.redirectUri
          : `http://${request.headers.host ?? 'localhost'}/api/center/v1/auth/${provider}/callback`;
      const url = new URL(config.authUrl);
      url.searchParams.set('client_id', config.clientId);
      url.searchParams.set('redirect_uri', redirectUri);
      url.searchParams.set('state', state);
      if (provider === 'dingtalk') {
        url.searchParams.set('response_type', 'code');
        url.searchParams.set('scope', 'openid');
        url.searchParams.set('prompt', 'consent');
      } else if (provider === 'wecom') {
        url.searchParams.set('login_type', 'CorpApp');
        url.searchParams.set('appid', config.clientId);
        url.searchParams.set('usertype', 'member');
      }
      return reply.redirect(url.toString(), 302);
    };

  // ---- config (GET): readiness status ----
  const configHandler =
    (provider: ProviderName) => async (_request: FastifyRequest, reply: FastifyReply) => {
      const row = (
        await pool.query<QueryResultRow>(
          `SELECT enabled, client_id FROM platform_oauth_settings WHERE host_id = $1 AND provider = $2`,
          [DEFAULT_HOST, provider]
        )
      ).rows[0];
      const enabled = Boolean(row?.['enabled']) && String(row?.['client_id'] ?? '').trim() !== '';
      return reply.send({ enabled });
    };

  // ---- callback (POST): exchange code → bind user → create session ----
  const callbackHandler =
    (provider: ProviderName) => async (request: FastifyRequest, reply: FastifyReply) => {
      const config = await loadConfig(pool, provider);
      if (!config) return providerDisabled(reply, request, provider);
      const body = (request.body ?? {}) as { authCode?: string; rememberMe?: boolean };
      const authCode = String(body['authCode'] ?? '').trim();
      if (authCode === '') {
        return reply.code(400).send({
          error: {
            code: 'invalid_request',
            message: 'authCode is required.',
            requestId: request.id
          }
        });
      }
      let providerUserId: string;
      try {
        const tokenResponse = await fetch(config.tokenUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            grant_type: 'authorization_code',
            client_id: config.clientId,
            code: authCode,
            redirect_uri: config.redirectUri
          })
        });
        if (!tokenResponse.ok) {
          return reply.code(502).send({
            error: {
              code: `${provider}_exchange_failed`,
              message: `The ${provider} code exchange failed.`,
              requestId: request.id
            }
          });
        }
        const tokenData = (await tokenResponse.json()) as Record<string, unknown>;
        providerUserId = String(
          tokenData['open_id'] ?? tokenData['openId'] ?? tokenData['userid'] ?? ''
        );
        if (providerUserId === '') {
          return reply.code(502).send({
            error: {
              code: `${provider}_identity_missing`,
              message: `The ${provider} response carries no user identity.`,
              requestId: request.id
            }
          });
        }
      } catch {
        return reply.code(502).send({
          error: {
            code: `${provider}_unreachable`,
            message: `The ${provider} API is unreachable.`,
            requestId: request.id
          }
        });
      }
      const binding = (
        await pool.query<QueryResultRow>(
          `SELECT * FROM identity_external_identities WHERE provider = $1 AND open_id = $2 LIMIT 1`,
          [provider, providerUserId]
        )
      ).rows[0];
      if (!binding) {
        return reply.code(403).send({
          error: {
            code: 'external_identity_unbound',
            message: `This ${provider} identity is not bound to any account.`,
            requestId: request.id
          }
        });
      }
      // Session mint for the bound user — through the identity service (the
      // same authority the password login uses), never a second SQL path.
      const boundUserId = String(binding['identity_user_id'] ?? '');
      const boundTenantId = String(binding['tenant_id'] ?? 'local');
      if (!identity) {
        return reply.code(503).send({
          error: {
            code: 'identity_unavailable',
            message: 'Session minting requires the identity service; it is not composed.',
            requestId: request.id
          }
        });
      }
      const minted = await identity.mintSessionForUser(
        boundUserId,
        body['rememberMe'] === true,
        loginDeviceMetadata(request)
      );
      if (!minted) {
        return reply.code(403).send({
          error: {
            code: 'bound_user_inactive',
            message: `The ${provider} identity is bound to an account that cannot receive a session.`,
            requestId: request.id
          }
        });
      }
      const cookie = `keeco_session=${minted.sessionToken}; Path=/; HttpOnly; SameSite=Strict`;
      return reply.header('set-cookie', cookie).send({
        tenantId: boundTenantId,
        activeSurface: 'app',
        requiresSelection: false,
        candidates: [
          { tenantId: boundTenantId, tenantName: boundTenantId, role: 'member', surface: 'app' }
        ]
      });
    };

  // Literal paths for the coverage ledger's static discovery.
  // Feishu is registered by feishu-oauth.ts with browser-bound state and
  // credential exchange. Other providers retain their separate adapters.
  app.get('/api/center/v1/auth/dingtalk/authorize', authorizeHandler('dingtalk'));
  app.get('/api/center/v1/auth/dingtalk/config', configHandler('dingtalk'));
  app.post('/api/center/v1/auth/dingtalk/callback', callbackHandler('dingtalk'));
  app.get('/api/center/v1/auth/wecom/authorize', authorizeHandler('wecom'));
  app.post('/api/center/v1/auth/wecom/callback', callbackHandler('wecom'));

  // ---- email OTP: honest unavailability until SMTP is composed ----
  // ---- email OTP: honest unavailability until SMTP is composed ----
  app.post('/api/center/v1/auth/email-otp/send', async (_request, reply) => {
    return reply.code(503).send({
      error: {
        code: 'email_otp_unavailable',
        message: 'Email OTP requires the SMTP adapter; none is composed on this deployment.',
        requestId: _request.id
      }
    });
  });

  app.post('/api/center/v1/auth/email-otp/verify', async (_request, reply) => {
    return reply.code(503).send({
      error: {
        code: 'email_otp_unavailable',
        message: 'Email OTP requires the SMTP adapter; none is composed on this deployment.',
        requestId: _request.id
      }
    });
  });

  // ---- forgot-password: honest unavailability until SMTP is composed ----
  app.post('/api/center/v1/auth/forgot-password', async (_request, reply) => {
    return reply.code(503).send({
      error: {
        code: 'password_reset_unavailable',
        message: 'Password reset requires the SMTP adapter; none is composed on this deployment.',
        requestId: _request.id
      }
    });
  });
}
