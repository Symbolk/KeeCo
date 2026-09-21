import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, QueryResultRow } from 'pg';
import { SecretsBox } from '@keeco/secrets';

/**
 * Enterprise authentication settings — the unified /api/v1 convention.
 * Per-tenant SSO provider configuration (SAML/OIDC/LDAP/WeCom/Feishu/DingTalk)
 * with SecretsBox-sealed client secrets (previews only, never plaintext).
 * Test/sync/certificate operations are live network actions against the
 * configured provider; until the provider adapters are composed they answer
 * the honest unavailability codes, never a fabricated success. The platform
 * (center) Feishu OAuth surface is host-scoped configuration for channel
 * integrations.
 */

export interface EnterpriseAuthRouteOptions {
  pool: Pool;
  secrets: SecretsBox;
  authorize: (actor: { tenantId: string; userId: string }, permission: string) => Promise<boolean>;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
}

const PROVIDERS = new Set(['saml', 'oidc', 'ldap', 'wecom', 'feishu', 'dingtalk']);
const DEFAULT_HOST = 'local';

function settingsWire(row: QueryResultRow, box: SecretsBox): Record<string, unknown> {
  const sealed = row['client_secret_sealed'];
  const hasSecret = sealed !== null && sealed !== undefined && sealed !== '';
  return {
    id: `${row['tenant_id']}:${row['provider']}`,
    tenantId: row['tenant_id'],
    provider: row['provider'],
    enabled: row['enabled'],
    corpId: row['corp_id'],
    clientId: row['client_id'],
    redirectUri: row['redirect_uri'],
    scope: row['scope'],
    authUrl: row['auth_url'],
    tokenUrl: row['token_url'],
    userInfoUrl: row['user_info_url'],
    extraConfig: row['extra_config'],
    hasClientSecret: hasSecret,
    ...(hasSecret
      ? {
          clientSecretPreview: (() => {
            try {
              const plain = box.decrypt(
                String(sealed),
                new TextEncoder().encode('enterprise-auth-secret')
              );
              return plain.length > 8 ? `${plain.slice(0, 4)}…${plain.slice(-4)}` : '****';
            } catch {
              return '****';
            }
          })()
        }
      : {}),
    createdAt: new Date(String(row['created_at'])).toISOString(),
    updatedAt: new Date(String(row['updated_at'])).toISOString()
  };
}

function platformWire(row: QueryResultRow, box: SecretsBox): Record<string, unknown> {
  const preview = (sealed: unknown): string | undefined => {
    if (sealed === null || sealed === undefined || sealed === '') return undefined;
    try {
      const plain = box.decrypt(String(sealed), new TextEncoder().encode('platform-oauth-secret'));
      return plain.length > 8 ? `${plain.slice(0, 4)}…${plain.slice(-4)}` : '****';
    } catch {
      return '****';
    }
  };
  return {
    hostId: row['host_id'],
    provider: row['provider'],
    enabled: row['enabled'],
    clientId: row['client_id'],
    redirectUri: row['redirect_uri'],
    scope: row['scope'],
    authUrl: row['auth_url'],
    tokenUrl: row['token_url'],
    userInfoUrl: row['user_info_url'],
    extraConfig: row['extra_config'],
    hasClientSecret: Boolean(row['client_secret_sealed']),
    clientSecretPreview: preview(row['client_secret_sealed']),
    hasEventVerificationToken: Boolean(row['event_verification_token_sealed']),
    eventVerificationTokenPreview: preview(row['event_verification_token_sealed']),
    hasEventEncryptKey: Boolean(row['event_encrypt_key_sealed']),
    eventEncryptKeyPreview: preview(row['event_encrypt_key_sealed']),
    messagingEnabled: row['messaging_enabled'],
    createdAt: new Date(String(row['created_at'])).toISOString(),
    updatedAt: new Date(String(row['updated_at'])).toISOString()
  };
}

export function registerEnterpriseAuthRoutes(
  app: FastifyInstance,
  options: EnterpriseAuthRouteOptions
): void {
  const { pool, secrets: box, authorize, resolveActor } = options;

  const requirePermission = async (
    request: FastifyRequest,
    permission: string,
    reply: FastifyReply
  ): Promise<{ tenantId: string; userId: string } | null> => {
    const actor = resolveActor(request);
    if (!actor) {
      reply.code(401).send({
        error: { code: 'authentication_required', message: 'Authentication is required.' }
      });
      return null;
    }
    if (!(await authorize(actor, permission))) {
      reply.code(403).send({ error: { code: 'forbidden', message: 'Permission is required.' } });
      return null;
    }
    return actor;
  };

  const providerOf = (request: FastifyRequest): string => {
    const raw = ((request.query as { provider?: string }).provider ?? '').trim();
    if (!PROVIDERS.has(raw)) return '';
    return raw;
  };

  // ---- tenant-surface SSO provider settings ----
  app.get('/api/v1/settings/enterprise-auth', async (request, reply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    const rows = await pool.query<QueryResultRow>(
      `SELECT * FROM enterprise_auth_settings WHERE tenant_id = $1 ORDER BY provider`,
      [actor.tenantId]
    );
    return reply.send({ data: rows.rows.map((row) => settingsWire(row, box)) });
  });

  app.post('/api/v1/settings/enterprise-auth/update', async (request, reply) => {
    const actor = await requirePermission(request, 'tenant.manage', reply);
    if (!actor) return reply;
    const provider = providerOf(request);
    if (provider === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_provider', message: 'A valid provider is required.' } });
    }
    const body = (request.body ?? {}) as Record<string, unknown>;
    const enabled = body['enabled'] === true;
    const str = (key: string): string | null =>
      typeof body[key] === 'string' ? (body[key] as string) : null;
    const extraConfig =
      body['extraConfig'] !== null &&
      typeof body['extraConfig'] === 'object' &&
      !Array.isArray(body['extraConfig'])
        ? JSON.stringify(body['extraConfig'])
        : '{}';
    const clientSecret = str('clientSecret');
    let sealedSecret: string | null = null;
    try {
      if (clientSecret !== null && clientSecret !== '') {
        try {
          sealedSecret = box.encrypt(
            clientSecret,
            new TextEncoder().encode('enterprise-auth-secret')
          );
        } catch (sealError) {
          reply.code(500).send({ error: { code: 'seal_failed', message: String(sealError) } });
          return reply;
        }
      }
      await pool.query(
        `INSERT INTO enterprise_auth_settings
         (tenant_id, provider, enabled, corp_id, client_id, client_secret_sealed,
          redirect_uri, scope, auth_url, token_url, user_info_url, extra_config, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now())
       ON CONFLICT (tenant_id, provider) DO UPDATE SET
         enabled = EXCLUDED.enabled,
         corp_id = COALESCE(NULLIF(EXCLUDED.corp_id, ''), enterprise_auth_settings.corp_id),
         client_id = COALESCE(NULLIF(EXCLUDED.client_id, ''), enterprise_auth_settings.client_id),
         client_secret_sealed = COALESCE(EXCLUDED.client_secret_sealed, enterprise_auth_settings.client_secret_sealed),
         redirect_uri = COALESCE(NULLIF(EXCLUDED.redirect_uri, ''), enterprise_auth_settings.redirect_uri),
         scope = COALESCE(NULLIF(EXCLUDED.scope, ''), enterprise_auth_settings.scope),
         auth_url = COALESCE(NULLIF(EXCLUDED.auth_url, ''), enterprise_auth_settings.auth_url),
         token_url = COALESCE(NULLIF(EXCLUDED.token_url, ''), enterprise_auth_settings.token_url),
         user_info_url = COALESCE(NULLIF(EXCLUDED.user_info_url, ''), enterprise_auth_settings.user_info_url),
         extra_config = COALESCE(EXCLUDED.extra_config, enterprise_auth_settings.extra_config),
         updated_at = now()`,
        [
          actor.tenantId,
          provider,
          enabled,
          str('corpId') ?? '',
          str('clientId') ?? '',
          sealedSecret,
          str('redirectUri') ?? '',
          str('scope') ?? '',
          str('authUrl') ?? '',
          str('tokenUrl') ?? '',
          str('userInfoUrl') ?? '',
          extraConfig
        ]
      );
    } catch (updateError) {
      return reply
        .code(500)
        .send({ error: { code: 'update_failed', message: String(updateError) } });
    }
    const row = (
      await pool.query<QueryResultRow>(
        `SELECT * FROM enterprise_auth_settings WHERE tenant_id = $1 AND provider = $2`,
        [actor.tenantId, provider]
      )
    ).rows[0]!;
    return reply.send(settingsWire(row, box));
  });

  app.post('/api/v1/settings/enterprise-auth/disable', async (request, reply) => {
    const actor = await requirePermission(request, 'tenant.manage', reply);
    if (!actor) return reply;
    const provider = providerOf(request);
    if (provider === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_provider', message: 'A valid provider is required.' } });
    }
    await pool.query(
      `UPDATE enterprise_auth_settings SET enabled = false, updated_at = now() WHERE tenant_id = $1 AND provider = $2`,
      [actor.tenantId, provider]
    );
    const row = (
      await pool.query<QueryResultRow>(
        `SELECT * FROM enterprise_auth_settings WHERE tenant_id = $1 AND provider = $2`,
        [actor.tenantId, provider]
      )
    ).rows[0];
    if (!row) {
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'Provider settings not found.' } });
    }
    return reply.send(settingsWire(row, box));
  });

  // ---- live network actions: honest unavailability until adapters land ----
  // Literal registrations (the coverage ledger's static discovery cannot see
  // loop-variable paths).
  const liveUnavailable = async (
    request: FastifyRequest,
    reply: FastifyReply,
    operation: string
  ): Promise<FastifyReply> => {
    const actor = await requirePermission(request, 'tenant.manage', reply);
    if (!actor) return reply;
    if (providerOf(request) === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_provider', message: 'A valid provider is required.' } });
    }
    return reply.code(503).send({
      error: {
        code: 'sso_provider_unavailable',
        message: `The ${operation} requires a live provider adapter; none is composed in this profile.`
      }
    });
  };
  app.post('/api/v1/settings/enterprise-auth/test', async (request, reply) =>
    liveUnavailable(request, reply, 'connection test')
  );
  app.post('/api/v1/settings/enterprise-auth/sync-dry-run', async (request, reply) =>
    liveUnavailable(request, reply, 'organization sync dry-run')
  );
  app.post('/api/v1/settings/enterprise-auth/rotate-certificate', async (request, reply) =>
    liveUnavailable(request, reply, 'certificate rotation')
  );

  // ---- platform (center) Feishu OAuth ----
  app.get('/api/center/v1/settings/enterprise-auth/feishu', async (request, reply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    const row = (
      await pool.query<QueryResultRow>(
        `SELECT * FROM platform_oauth_settings WHERE host_id = $1 AND provider = 'feishu'`,
        [DEFAULT_HOST]
      )
    ).rows[0];
    if (!row) {
      // Defaults for an unconfigured host — the wire shape, all-clear secrets.
      return reply.send({
        hostId: DEFAULT_HOST,
        provider: 'feishu',
        enabled: false,
        clientId: '',
        redirectUri: '',
        scope: '',
        authUrl: '',
        tokenUrl: '',
        userInfoUrl: '',
        extraConfig: {},
        hasClientSecret: false,
        hasEventVerificationToken: false,
        hasEventEncryptKey: false,
        messagingEnabled: false
      });
    }
    return reply.send(platformWire(row, box));
  });

  app.post('/api/center/v1/settings/enterprise-auth/feishu/update', async (request, reply) => {
    const actor = await requirePermission(request, 'tenant.manage', reply);
    if (!actor) return reply;
    const body = (request.body ?? {}) as Record<string, unknown>;
    const enabled = body['enabled'] === true;
    const str = (key: string): string | null =>
      typeof body[key] === 'string' ? (body[key] as string) : null;
    const seal = (value: string | null): string | null =>
      value !== null && value !== ''
        ? box.encrypt(value, new TextEncoder().encode('platform-oauth-secret'))
        : null;
    await pool.query(
      `INSERT INTO platform_oauth_settings
         (host_id, provider, enabled, client_id, client_secret_sealed,
          event_verification_token_sealed, event_encrypt_key_sealed,
          messaging_enabled, redirect_uri, scope, auth_url, token_url, user_info_url, extra_config, updated_at)
       VALUES ($1,'feishu',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,now())
       ON CONFLICT (host_id, provider) DO UPDATE SET
         enabled = EXCLUDED.enabled,
         client_id = COALESCE(NULLIF(EXCLUDED.client_id, ''), platform_oauth_settings.client_id),
         client_secret_sealed = COALESCE(EXCLUDED.client_secret_sealed, platform_oauth_settings.client_secret_sealed),
         event_verification_token_sealed = COALESCE(EXCLUDED.event_verification_token_sealed, platform_oauth_settings.event_verification_token_sealed),
         event_encrypt_key_sealed = COALESCE(EXCLUDED.event_encrypt_key_sealed, platform_oauth_settings.event_encrypt_key_sealed),
         messaging_enabled = EXCLUDED.messaging_enabled,
         redirect_uri = COALESCE(NULLIF(EXCLUDED.redirect_uri, ''), platform_oauth_settings.redirect_uri),
         scope = COALESCE(NULLIF(EXCLUDED.scope, ''), platform_oauth_settings.scope),
         auth_url = COALESCE(NULLIF(EXCLUDED.auth_url, ''), platform_oauth_settings.auth_url),
         token_url = COALESCE(NULLIF(EXCLUDED.token_url, ''), platform_oauth_settings.token_url),
         user_info_url = COALESCE(NULLIF(EXCLUDED.user_info_url, ''), platform_oauth_settings.user_info_url),
         extra_config = COALESCE(EXCLUDED.extra_config, platform_oauth_settings.extra_config),
         updated_at = now()`,
      [
        DEFAULT_HOST,
        enabled,
        str('clientId') ?? '',
        seal(str('clientSecret')),
        seal(str('eventVerificationToken')),
        seal(str('eventEncryptKey')),
        body['messagingEnabled'] === true,
        str('redirectUri') ?? '',
        str('scope') ?? '',
        str('authUrl') ?? '',
        str('tokenUrl') ?? '',
        str('userInfoUrl') ?? '',
        body['extraConfig'] !== null &&
        typeof body['extraConfig'] === 'object' &&
        !Array.isArray(body['extraConfig'])
          ? JSON.stringify(body['extraConfig'])
          : '{}'
      ]
    );
    const row = (
      await pool.query<QueryResultRow>(
        `SELECT * FROM platform_oauth_settings WHERE host_id = $1 AND provider = 'feishu'`,
        [DEFAULT_HOST]
      )
    ).rows[0]!;
    return reply.send(platformWire(row, box));
  });
}
