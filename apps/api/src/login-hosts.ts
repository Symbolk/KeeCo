import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import { newEntityId } from '@keeco/ids';
import { SecretsBox } from '@keeco/secrets';

/**
 * Login host management — the center settings surface for branded login
 * hosts: host identity (hostname/displayName/isDefault), per-host auth
 * method flags (password/OTP/Feishu/DingTalk/WeCom), SMTP settings (sealed
 * password, presence-only readback), and per-host OAuth configuration (the
 * platform_oauth_settings table from 0059, one row per host+provider).
 */

export interface LoginHostRouteOptions {
  pool: Pool;
  secrets: SecretsBox;
  authorizePlatform: (
    actor: { tenantId: string; userId: string },
    permission: string
  ) => Promise<boolean>;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
}

const SMTP_AAD = 'login-host-smtp-password';

function canonicalHostname(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const host = value.trim().toLowerCase();
  if (/^\[[a-f0-9:.]+\]$/.test(host) && isIP(host.slice(1, -1)) === 6) {
    return new URL(`http://${host}`).hostname;
  }
  if (!host || /[^\p{L}\p{M}\p{N}.-]/u.test(host)) return null;
  const ascii = domainToASCII(host);
  // Reject browser shorthand IPs (127.1, octal, hex) rather than registering a different host.
  if (!ascii || (isIP(ascii) && ascii !== host) || ascii.length > 253) return null;
  return ascii.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    ? ascii
    : null;
}

interface HostWriteResult {
  status: number;
  payload: Record<string, unknown>;
}

async function writeHost(
  pool: Pool,
  reply: FastifyReply,
  write: (client: PoolClient) => Promise<HostWriteResult>
): Promise<FastifyReply> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Serialize default selection, including the first insert into an empty table.
    // Ordinary configuration reads can continue throughout the transaction.
    await client.query('LOCK TABLE platform_login_hosts IN SHARE ROW EXCLUSIVE MODE');
    const result = await write(client);
    await client.query(result.status < 400 ? 'COMMIT' : 'ROLLBACK');
    return reply.code(result.status).send(result.payload);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function hostWire(row: QueryResultRow): Record<string, unknown> {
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
    hasSmtpPassword: Boolean(row['smtp_password_sealed']),
    createdAt: new Date(String(row['created_at'])).toISOString(),
    updatedAt: new Date(String(row['updated_at'])).toISOString()
  };
}

export function loginHostOAuthWire(
  row: QueryResultRow | undefined,
  hostId: string,
  provider: string
): Record<string, unknown> {
  if (!row) {
    return { hostId, provider, enabled: false, clientId: '', hasClientSecret: false };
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
    hasClientSecret: Boolean(row['client_secret_sealed']),
    hasEventVerificationToken: Boolean(row['event_verification_token_sealed']),
    hasEventEncryptKey: Boolean(row['event_encrypt_key_sealed']),
    messagingEnabled: row['messaging_enabled'],
    createdAt: new Date(String(row['created_at'])).toISOString(),
    updatedAt: new Date(String(row['updated_at'])).toISOString()
  };
}

export async function requireLoginHostManager(
  options: Pick<LoginHostRouteOptions, 'authorizePlatform' | 'resolveActor'>,
  request: FastifyRequest,
  reply: FastifyReply
): Promise<{ tenantId: string; userId: string } | null> {
  const actor = options.resolveActor(request);
  if (!actor) {
    reply.code(401).send({
      error: { code: 'authentication_required', message: 'Authentication is required.' }
    });
    return null;
  }
  if (actor.tenantId !== '' || !(await options.authorizePlatform(actor, 'tenant.manage'))) {
    reply.code(403).send({ error: { code: 'forbidden', message: 'Permission is required.' } });
    return null;
  }
  return actor;
}

export function registerLoginHostRoutes(
  app: FastifyInstance,
  options: LoginHostRouteOptions
): void {
  const { pool, secrets: box } = options;

  // ---- host CRUD ----
  app.get('/api/center/v1/settings/login-hosts', async (request, reply) => {
    const actor = await requireLoginHostManager(options, request, reply);
    if (!actor) return reply;
    const rows = await pool.query<QueryResultRow>(
      `SELECT * FROM platform_login_hosts ORDER BY is_default DESC, hostname`
    );
    return reply.send({ items: rows.rows.map(hostWire) });
  });

  app.get('/api/center/v1/settings/login-hosts/detail', async (request, reply) => {
    const actor = await requireLoginHostManager(options, request, reply);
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
    return reply.send(hostWire(row));
  });

  app.post('/api/center/v1/settings/login-hosts', async (request, reply) => {
    const actor = await requireLoginHostManager(options, request, reply);
    if (!actor) return reply;
    const body = (request.body ?? {}) as Record<string, unknown>;
    const hostname = canonicalHostname(body['hostname']);
    const displayName = typeof body['displayName'] === 'string' ? body['displayName'].trim() : '';
    if (!hostname || !displayName) {
      return reply.code(400).send({
        error: {
          code: 'invalid_request',
          message: 'A valid hostname and display name are required.'
        }
      });
    }
    const smtpPassword = typeof body['smtpPassword'] === 'string' ? body['smtpPassword'] : '';
    const id = newEntityId();
    return writeHost(pool, reply, async (client) => {
      const existing = await client.query(
        'SELECT id FROM platform_login_hosts WHERE hostname = $1',
        [hostname]
      );
      if (existing.rowCount) {
        return {
          status: 409,
          payload: {
            error: { code: 'conflict', message: 'A host with this hostname already exists.' }
          }
        };
      }
      const isDefault =
        body['isDefault'] === true ||
        !(await client.query('SELECT 1 FROM platform_login_hosts WHERE is_default')).rowCount;
      if (isDefault) {
        await client.query(
          `UPDATE platform_login_hosts SET is_default = false, updated_at = now() WHERE is_default`
        );
      }
      const inserted = (
        await client.query<QueryResultRow>(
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
      return { status: 201, payload: hostWire(inserted) };
    });
  });

  app.post('/api/center/v1/settings/login-hosts/update', async (request, reply) => {
    const actor = await requireLoginHostManager(options, request, reply);
    if (!actor) return reply;
    const hostId = String((request.query as { hostId?: string }).hostId ?? '').trim();
    if (hostId === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'hostId is required.' } });
    }
    const body = (request.body ?? {}) as Record<string, unknown>;
    const displayName = body['displayName'];
    if (displayName !== undefined && (typeof displayName !== 'string' || !displayName.trim())) {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'A display name is required.' } });
    }
    return writeHost(pool, reply, async (client) => {
      const existing = (
        await client.query<QueryResultRow>(`SELECT * FROM platform_login_hosts WHERE id = $1`, [
          hostId
        ])
      ).rows[0];
      if (!existing) {
        return {
          status: 404,
          payload: { error: { code: 'not_found', message: 'Login host not found.' } }
        };
      }
      if (
        body['hostname'] !== undefined &&
        body['hostname'] !== existing['hostname'] &&
        canonicalHostname(body['hostname']) !== existing['hostname']
      ) {
        return {
          status: 400,
          payload: {
            error: { code: 'hostname_immutable', message: 'The hostname cannot be changed.' }
          }
        };
      }
      if (body['isDefault'] === false && existing['is_default']) {
        return {
          status: 409,
          payload: {
            error: {
              code: 'default_host_required',
              message: 'Choose another default host before clearing this one.'
            }
          }
        };
      }
      const isDefault = body['isDefault'] === true || existing['is_default'];
      if (isDefault && !existing['is_default']) {
        await client.query(
          `UPDATE platform_login_hosts SET is_default = false, updated_at = now() WHERE is_default`
        );
      }
      const smtpPassword = typeof body['smtpPassword'] === 'string' ? body['smtpPassword'] : '';
      const updated = (
        await client.query<QueryResultRow>(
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
            typeof displayName === 'string' ? displayName.trim() : existing['display_name'],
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
            body['smtpPort'] !== undefined
              ? Number(body['smtpPort'])
              : Number(existing['smtp_port']),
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
            body['smtpUseTls'] !== undefined
              ? body['smtpUseTls'] === true
              : existing['smtp_use_tls']
          ]
        )
      ).rows[0]!;
      return { status: 200, payload: hostWire(updated) };
    });
  });

  // ---- OAuth per host+provider ----
  app.get('/api/center/v1/settings/login-hosts/oauth/detail', async (request, reply) => {
    const actor = await requireLoginHostManager(options, request, reply);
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
    return reply.send(loginHostOAuthWire(row, hostId, provider));
  });

  app.post('/api/center/v1/settings/login-hosts/oauth/update', async (request, reply) => {
    const actor = await requireLoginHostManager(options, request, reply);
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
    return reply.send(loginHostOAuthWire(row, hostId, provider));
  });
}
