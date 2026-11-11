import type { Pool } from 'pg';
import type { EnterpriseAuthStore } from './enterprise-auth-store.js';
export class PgEnterpriseAuthStore implements EnterpriseAuthStore {
  constructor(private readonly pool: Pool) {}
  async list(tenantId: string) {
    return (
      await this.pool.query(
        'SELECT * FROM enterprise_auth_settings WHERE tenant_id=$1 ORDER BY provider',
        [tenantId]
      )
    ).rows;
  }
  async get(tenantId: string, provider: string) {
    return (
      await this.pool.query(
        'SELECT * FROM enterprise_auth_settings WHERE tenant_id=$1 AND provider=$2',
        [tenantId, provider]
      )
    ).rows[0];
  }
  async put(values: unknown[]) {
    await this.pool.query(
      `INSERT INTO enterprise_auth_settings
         (tenant_id, provider, enabled, corp_id, client_id, client_secret_sealed,
          redirect_uri, scope, auth_url, token_url, user_info_url, extra_config, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,COALESCE($12::jsonb, '{}'::jsonb),now())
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
         extra_config = COALESCE($12::jsonb, enterprise_auth_settings.extra_config),
         updated_at = now()`,
      values
    );
  }
  async disable(tenantId: string, provider: string) {
    await this.pool.query(
      'UPDATE enterprise_auth_settings SET enabled=false,updated_at=now() WHERE tenant_id=$1 AND provider=$2',
      [tenantId, provider]
    );
  }
}
