import type { Pool, PoolClient } from 'pg';
import {
  loginHostFields,
  type LoginHostRow,
  type LoginHostStore,
  type LoginHostTransaction
} from './login-host-store.js';

class PgHostTransaction implements LoginHostTransaction {
  constructor(private readonly db: Pick<PoolClient, 'query'>) {}
  async list() {
    return (
      await this.db.query<LoginHostRow>(
        'SELECT * FROM platform_login_hosts ORDER BY is_default DESC,hostname'
      )
    ).rows;
  }
  async get(id: string) {
    return (
      await this.db.query<LoginHostRow>('SELECT * FROM platform_login_hosts WHERE id=$1', [id])
    ).rows[0];
  }
  async findHostname(hostname: string) {
    return (
      await this.db.query<LoginHostRow>('SELECT * FROM platform_login_hosts WHERE hostname=$1', [
        hostname
      ])
    ).rows[0];
  }
  async hasDefault() {
    return !!(await this.db.query('SELECT 1 FROM platform_login_hosts WHERE is_default')).rowCount;
  }
  async clearDefaults() {
    await this.db.query(
      'UPDATE platform_login_hosts SET is_default=false,updated_at=now() WHERE is_default'
    );
  }
  async insert(row: LoginHostRow) {
    return (
      await this.db.query<LoginHostRow>(
        `INSERT INTO platform_login_hosts(${loginHostFields.join(',')}) VALUES (${loginHostFields.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING *`,
        loginHostFields.map((key) => row[key])
      )
    ).rows[0]!;
  }
  async update(id: string, row: LoginHostRow) {
    const fields = loginHostFields.filter((key) => key !== 'id' && key !== 'hostname');
    return (
      await this.db.query<LoginHostRow>(
        `UPDATE platform_login_hosts SET ${fields.map((key, i) => key + '=$' + (i + 2)).join(',')},updated_at=now() WHERE id=$1 RETURNING *`,
        [id, ...fields.map((key) => row[key])]
      )
    ).rows[0]!;
  }
}
export class PgLoginHostStore implements LoginHostStore {
  constructor(private readonly pool: Pool) {}
  list() {
    return new PgHostTransaction(this.pool).list();
  }
  get(id: string) {
    return new PgHostTransaction(this.pool).get(id);
  }
  async within<T>(work: (tx: LoginHostTransaction) => Promise<T>) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('LOCK TABLE platform_login_hosts IN SHARE ROW EXCLUSIVE MODE');
      const result = await work(new PgHostTransaction(client));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  async resolveOAuthHostAlias(alias: string) {
    return alias;
  }
  async getOAuth(hostId: string, provider: string) {
    return (
      await this.pool.query(
        'SELECT * FROM platform_oauth_settings WHERE host_id=$1 AND provider=$2',
        [hostId, provider]
      )
    ).rows[0];
  }
  async putOAuth(values: unknown[]) {
    await this.pool.query(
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
      values
    );
  }
}
