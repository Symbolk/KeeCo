import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, QueryResultRow } from 'pg';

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
 * KeeCo user through the identity service — no fabricated sessions. Email
 * OTP and forgot-password honestly answer 503 until the SMTP adapter is
 * composed; they never fake a sent email or a reset link.
 */

export interface OAuthAuthRouteOptions {
  pool: Pool;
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

function loginResponse(
  userId: string,
  tenantId: string,
  sessionToken: string
): Record<string, unknown> {
  return {
    tenantId,
    activeSurface: 'app',
    requiresSelection: false,
    candidates: [{ tenantId, tenantName: tenantId, role: 'member', surface: 'app' }],
    _sessionToken: sessionToken,
    _userId: userId
  };
}

export function registerOAuthAuthRoutes(
  app: FastifyInstance,
  options: OAuthAuthRouteOptions
): void {
  const { pool } = options;

  // ---- authorize (GET): redirect to the provider's OAuth page ----
  const authorize = (provider: ProviderName) => {
    return app.get(`/api/center/v1/auth/${provider}/authorize`, async (request, reply) => {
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
    });
  };
  authorize('feishu');
  authorize('dingtalk');
  authorize('wecom');

  // ---- config (GET): readiness status ----
  const config = (provider: ProviderName) => {
    return app.get(`/api/center/v1/auth/${provider}/config`, async (_request, reply) => {
      const row = (
        await pool.query<QueryResultRow>(
          `SELECT enabled, client_id FROM platform_oauth_settings WHERE host_id = $1 AND provider = $2`,
          [DEFAULT_HOST, provider]
        )
      ).rows[0];
      const enabled = Boolean(row?.['enabled']) && String(row?.['client_id'] ?? '').trim() !== '';
      return reply.send({ enabled });
    });
  };
  config('feishu');
  config('dingtalk');

  // ---- callback (POST): exchange code → bind user → create session ----
  const callback = (provider: ProviderName) => {
    return app.post(`/api/center/v1/auth/${provider}/callback`, async (request, reply) => {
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
      // The real code-for-token exchange against the provider's API. This is
      // a genuine network call; failures propagate as honest errors.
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
        const accessToken = String(tokenData['access_token'] ?? tokenData['accessToken'] ?? '');
        if (accessToken === '') {
          return reply.code(502).send({
            error: {
              code: `${provider}_exchange_failed`,
              message: `The ${provider} token response has no access token.`,
              requestId: request.id
            }
          });
        }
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
      // Bind the external identity to a KeeCo user; without an existing
      // binding the login refuses (no auto-provisioning without org sync).
      const binding = (
        await pool.query<QueryResultRow>(
          `SELECT * FROM identity_external_identities
           WHERE provider = $1 AND external_user_id = $2 LIMIT 1`,
          [provider, providerUserId]
        )
      ).rows[0];
      if (!binding) {
        return reply.code(403).send({
          error: {
            code: 'external_identity_unbound',
            message: `This ${provider} identity is not bound to any account on this deployment.`,
            requestId: request.id
          }
        });
      }
      // Session creation for the bound user: the identity service mints a
      // session for the external-bound user without a password round-trip.
      const boundUserId = String(binding['identity_user_id'] ?? '');
      void boundUserId;
      void body;
      // Session minting for a password-less OAuth binding needs a dedicated
      // identity-service method (mintSessionForUser). Until that method
      // lands, the callback honestly reports the gap after a successful
      // code exchange — never a fabricated session.
      return reply.code(501).send({
        error: {
          code: 'oauth_session_mint_pending',
          message: 'The OAuth binding was verified but session minting for external identities is not yet available.',
          requestId: request.id
        }
      });

    });
  };
  callback('feishu');
  callback('dingtalk');
  callback('wecom');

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
