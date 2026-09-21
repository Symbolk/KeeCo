import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, QueryResultRow } from 'pg';
import { SecretsBox } from '@keeco/secrets';

/**
 * Login host management — the center settings surface for branded login
 * hosts: host identity (hostname/displayName/isDefault), per-host auth
 * method flags (password/OTP/Feishu/DingTalk/WeCom), SMTP settings (sealed
 * password, preview-only readback), and per-host OAuth configuration (the
 * platform_oauth_settings table from 0059, one row per host+provider).
 */

export interface LoginHostRouteOptions {
  pool: Pool;
  secrets: SecretsBox;
  authorize: (actor: { tenantId: string; userId: string }, permission: string) => Promise<boolean>;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
}

const SMTP_AAD = 'login-host-smtp-password';

function hostWire(row: QueryResultRow, box: SecretsBox): Record<string, unknown> {
  const sealed = row['smtp_password_sealed'];
  const hasPassword = sealed !== null && sealed !== undefined && sealed !== '';
  let preview: string | undefined;
  if (hasPassword) {
    try {
      const plain = box.decrypt(String(sealed), new TextEncoder().encode(SMTP_AAD));
      preview = plain.length > 8 ? `${plain.slice(0, 4)}…${plain.slice(-4)}` : '****';
    } catch {
      preview = '****';
    }
  }
  return {
    id: row['id'],
    hostname: row['hostname'],
    displayName: row['display_name'],
    isDefault: row['is_default'],
    passwordEnabled: row['password_enabled'],
    emailOtpEnabled: row['email_otp_enabled'],
    feishuEnabled: row['feishu_enabled'],
    dingtalkEnabled: row['dingtalk_enabled'],
    wecomEnabled: row['wecom_enabled'],
    smtpHost: row['smtp_host'],
    smtpPort: Number(row['smtp_port']),
    smtpUsername: row['smtp_username'],
    smtpFromAddress: row['smtp_from_address'],
    smtpFromName: row['smtp_from_name'],
    smtpUseTls: row['smtp_use_tls'],
    hasSmtpPassword: hasPassword,
    ...(preview !== undefined ? { smtpPasswordPreview: preview } : {}),
    createdAt: new Date(String(row['created_at'])).toISOString(),
    updatedAt: new Date(String(row['updated_at'])).toISOString()
  };
}

function oauthWire(
  row: QueryResultRow | undefined,
  box: SecretsBox,
  hostId: string,
  provider: string
): Record<string, unknown> {
  if (!row) {
    return { hostId, provider, enabled: false, clientId: '', hasClientSecret: false };
  }
  const sealed = row['client_secret_sealed'];
  const hasSecret = sealed !== null && sealed !== undefined && sealed !== '';
  let preview: string | undefined;
  if (hasSecret) {
    try {
      const plain = box.decrypt(String(sealed), new TextEncoder().encode('platform-oauth-secret'));
      preview = plain.length > 8 ? `${plain.slice(0, 4)}…${plain.slice(-4)}` : '****';
    } catch {
      preview = '****';
    }
  }
  return {
    hostId,
    provider,
    enabled: row['enabled'],
    clientId: row['client_id'],
    redirectUri: row['redirect_uri'],
    scope: row['scope'],
    authUrl: row['auth_url'],
    tokenUrl: row['token_url'],
    userInfoUrl: row['user_info_url'],
    extraConfig: row['extra_config'],
    hasClientSecret: hasSecret,
    ...(preview !== undefined ? { clientSecretPreview: preview } : {}),
    hasEventVerificationToken: Boolean(row['event_verification_token_sealed']),
    hasEventEncryptKey: Boolean(row['event_encrypt_key_sealed']),
    messagingEnabled: row['messaging_enabled'],
    createdAt: new Date(String(row['created_at'])).toISOString(),
    updatedAt: new Date(String(row['updated_at'])).toISOString()
  };
}

export function registerLoginHostRoutes(
  app: FastifyInstance,
  options: LoginHostRouteOptions
): void {
  const { pool, secrets: box, authorize, resolveActor } = options;

  const requirePermission = async (
    request: FastifyRequest,
    permission: string,
    reply: FastifyReply
  ): Promise<{ tenantId: string; userId: string } | null> => {
    const actor = resolveActor(request);
    if (!actor) {
      reply
        .code(401)
        .send({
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

  // ---- host CRUD ----
  app.get('/api/center/v1/settings/login-hosts', async (request, reply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    const rows = await pool.query<QueryResultRow>(
      `SELECT * FROM platform_login_hosts ORDER BY is_default DESC, hostname`
    );
    return reply.send({ items: rows.rows.map((row) => hostWire(row, box)) });
  });

  app.get('/api/center/v1/settings/login-hosts/detail', async (request, reply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    const hostId = String((request.query as { hostId?: string }).hostId ?? '').trim();
    if (hostId === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'hostId is required.' } });
    }
    const row = (
      await pool.query<QueryResultRow>(`SELECT * FROM platform_login_hosts WHERE id = $1`, [hostId])
    ).rows[0];
    if (!row) {
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'Login host not found.' } });
    }
    return reply.send(hostWire(row, box));
  });

  app.post('/api/center/v1/settings/login-hosts', async (request, reply) => {
    const actor = await requirePermission(request, 'tenant.manage', reply);
    if (!actor) return reply;
    const body = (request.body ?? {}) as Record<string, unknown>;
    const hostname = String(body['hostname'] ?? '')
      .trim()
      .toLowerCase();
    const displayName = String(body['displayName'] ?? '').trim();
    if (hostname === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'hostname is required.' } });
    }
    const isDefault = body['isDefault'] === true;
    const smtpPassword = typeof body['smtpPassword'] === 'string' ? body['smtpPassword'] : '';
    const id = `host_${hostname.replace(/[^a-z0-9]/g, '_').slice(0, 40)}`;
    const existing = (
      await pool.query<QueryResultRow>(`SELECT id FROM platform_login_hosts WHERE hostname = $1`, [
        hostname
      ])
    ).rows[0];
    if (existing) {
      return reply
        .code(409)
        .send({
          error: { code: 'conflict', message: 'A host with this hostname already exists.' }
        });
    }
    // Clear other defaults if this one is default
    if (isDefault) {
      await pool.query(`UPDATE platform_login_hosts SET is_default = false WHERE is_default`);
    }
    const inserted = (
      await pool.query<QueryResultRow>(
        `INSERT INTO platform_login_hosts
         (id, hostname, display_name, is_default, password_enabled, email_otp_enabled,
          feishu_enabled, dingtalk_enabled, wecom_enabled,
          smtp_host, smtp_port, smtp_username, smtp_password_sealed,
          smtp_from_address, smtp_from_name, smtp_use_tls)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       RETURNING *`,
        [
          id,
          hostname,
          displayName,
          isDefault,
          body['passwordEnabled'] !== false,
          body['emailOtpEnabled'] === true,
          body['feishuEnabled'] === true,
          body['dingtalkEnabled'] === true,
          body['wecomEnabled'] === true,
          String(body['smtpHost'] ?? ''),
          Number(body['smtpPort'] ?? 587) || 587,
          String(body['smtpUsername'] ?? ''),
          smtpPassword !== ''
            ? box.encrypt(smtpPassword, new TextEncoder().encode(SMTP_AAD))
            : null,
          String(body['smtpFromAddress'] ?? ''),
          String(body['smtpFromName'] ?? ''),
          body['smtpUseTls'] !== false
        ]
      )
    ).rows[0]!;
    return reply.code(201).send(hostWire(inserted, box));
  });

  app.post('/api/center/v1/settings/login-hosts/update', async (request, reply) => {
    const actor = await requirePermission(request, 'tenant.manage', reply);
    if (!actor) return reply;
    const hostId = String((request.query as { hostId?: string }).hostId ?? '').trim();
    if (hostId === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'hostId is required.' } });
    }
    const body = (request.body ?? {}) as Record<string, unknown>;
    const existing = (
      await pool.query<QueryResultRow>(`SELECT * FROM platform_login_hosts WHERE id = $1`, [hostId])
    ).rows[0];
    if (!existing) {
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'Login host not found.' } });
    }
    const isDefault = body['isDefault'] === true;
    if (isDefault && !existing['is_default']) {
      await pool.query(`UPDATE platform_login_hosts SET is_default = false WHERE is_default`);
    }
    const smtpPassword = typeof body['smtpPassword'] === 'string' ? body['smtpPassword'] : '';
    const updated = (
      await pool.query<QueryResultRow>(
        `UPDATE platform_login_hosts SET
         display_name = $2, is_default = $3,
         password_enabled = $4, email_otp_enabled = $5,
         feishu_enabled = $6, dingtalk_enabled = $7, wecom_enabled = $8,
         smtp_host = $9, smtp_port = $10, smtp_username = $11,
         smtp_password_sealed = COALESCE($12, smtp_password_sealed),
         smtp_from_address = $13, smtp_from_name = $14, smtp_use_tls = $15,
         updated_at = now()
       WHERE id = $1 RETURNING *`,
        [
          hostId,
          body['displayName'] !== undefined
            ? String(body['displayName'])
            : existing['display_name'],
          isDefault,
          body['passwordEnabled'] !== undefined
            ? body['passwordEnabled'] === true
            : existing['password_enabled'],
          body['emailOtpEnabled'] !== undefined
            ? body['emailOtpEnabled'] === true
            : existing['email_otp_enabled'],
          body['feishuEnabled'] !== undefined
            ? body['feishuEnabled'] === true
            : existing['feishu_enabled'],
          body['dingtalkEnabled'] !== undefined
            ? body['dingtalkEnabled'] === true
            : existing['dingtalk_enabled'],
          body['wecomEnabled'] !== undefined
            ? body['wecomEnabled'] === true
            : existing['wecom_enabled'],
          body['smtpHost'] !== undefined ? String(body['smtpHost']) : existing['smtp_host'],
          body['smtpPort'] !== undefined ? Number(body['smtpPort']) : Number(existing['smtp_port']),
          body['smtpUsername'] !== undefined
            ? String(body['smtpUsername'])
            : existing['smtp_username'],
          smtpPassword !== ''
            ? box.encrypt(smtpPassword, new TextEncoder().encode(SMTP_AAD))
            : null,
          body['smtpFromAddress'] !== undefined
            ? String(body['smtpFromAddress'])
            : existing['smtp_from_address'],
          body['smtpFromName'] !== undefined
            ? String(body['smtpFromName'])
            : existing['smtp_from_name'],
          body['smtpUseTls'] !== undefined ? body['smtpUseTls'] === true : existing['smtp_use_tls']
        ]
      )
    ).rows[0]!;
    return reply.send(hostWire(updated, box));
  });

  // ---- OAuth per host+provider ----
  app.get('/api/center/v1/settings/login-hosts/oauth/detail', async (request, reply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    const query = request.query as { hostId?: string; provider?: string };
    const hostId = String(query['hostId'] ?? '').trim();
    const provider = String(query['provider'] ?? '').trim();
    if (hostId === '' || provider === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'hostId and provider are required.' } });
    }
    const row = (
      await pool.query<QueryResultRow>(
        `SELECT * FROM platform_oauth_settings WHERE host_id = $1 AND provider = $2`,
        [hostId, provider]
      )
    ).rows[0];
    return reply.send(oauthWire(row, box, hostId, provider));
  });

  app.post('/api/center/v1/settings/login-hosts/oauth/update', async (request, reply) => {
    const actor = await requirePermission(request, 'tenant.manage', reply);
    if (!actor) return reply;
    const query = request.query as { hostId?: string; provider?: string };
    const hostId = String(query['hostId'] ?? '').trim();
    const provider = String(query['provider'] ?? '').trim();
    if (hostId === '' || provider === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'hostId and provider are required.' } });
    }
    const host = (
      await pool.query<QueryResultRow>(`SELECT id FROM platform_login_hosts WHERE id = $1`, [
        hostId
      ])
    ).rows[0];
    if (!host) {
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'Login host not found.' } });
    }
    const body = (request.body ?? {}) as Record<string, unknown>;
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
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,now())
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
        hostId,
        provider,
        body['enabled'] === true,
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
        `SELECT * FROM platform_oauth_settings WHERE host_id = $1 AND provider = $2`,
        [hostId, provider]
      )
    ).rows[0]!;
    return reply.send(oauthWire(row, box, hostId, provider));
  });
}
