import type { SqliteDatabase } from '@keeco/storage/local';
import type { EnterpriseAuthStore } from './enterprise-auth-store.js';
export class SqliteEnterpriseAuthStore implements EnterpriseAuthStore {
  private constructor(private readonly database: SqliteDatabase) {}
  static async open(database: SqliteDatabase) {
    await database.migrate('enterprise-auth-settings', 1, [
      {
        sql: `CREATE TABLE enterprise_auth_settings(tenant_id TEXT NOT NULL REFERENCES identity_tenants(id),provider TEXT NOT NULL,record TEXT NOT NULL CHECK(json_valid(record)),PRIMARY KEY(tenant_id,provider))`
      }
    ]);
    return new SqliteEnterpriseAuthStore(database);
  }
  async list(tenantId: string) {
    return (
      await this.database.query(
        'SELECT record FROM enterprise_auth_settings WHERE tenant_id=? ORDER BY provider',
        [tenantId]
      )
    ).rows.map((row) => JSON.parse(String(row.record)) as Record<string, unknown>);
  }
  async get(tenantId: string, provider: string) {
    const row = (
      await this.database.query(
        'SELECT record FROM enterprise_auth_settings WHERE tenant_id=? AND provider=?',
        [tenantId, provider]
      )
    ).rows[0];
    return row ? (JSON.parse(String(row.record)) as Record<string, unknown>) : undefined;
  }
  async put(values: unknown[]) {
    const fields = [
      'tenant_id',
      'provider',
      'enabled',
      'corp_id',
      'client_id',
      'client_secret_sealed',
      'redirect_uri',
      'scope',
      'auth_url',
      'token_url',
      'user_info_url',
      'extra_config'
    ];
    const next: Record<string, unknown> = Object.fromEntries(
      fields.map((key, i) => [key, values[i]])
    );
    const tenantId = String(next.tenant_id),
      provider = String(next.provider);
    await this.database.coordinate('enterprise-auth-settings', async () => {
      const previous = await this.get(tenantId, provider);
      const now = new Date().toISOString();
      if (previous) {
        for (const key of fields.slice(3, 11))
          if (next[key] === null || (key !== 'client_secret_sealed' && next[key] === ''))
            next[key] = previous[key];
      }
      next.extra_config =
        values[11] === null ? (previous?.extra_config ?? {}) : JSON.parse(String(values[11]));
      next.created_at = previous?.created_at ?? now;
      next.updated_at = now;
      await this.database.query(
        'INSERT INTO enterprise_auth_settings(tenant_id,provider,record) VALUES(?,?,?) ON CONFLICT(tenant_id,provider) DO UPDATE SET record=excluded.record',
        [tenantId, provider, JSON.stringify(next)]
      );
    });
  }
  async disable(tenantId: string, provider: string) {
    await this.database.coordinate('enterprise-auth-settings', async () => {
      await this.database.query(
        "UPDATE enterprise_auth_settings SET record=json_set(record,'$.enabled',json('false'),'$.updated_at',?) WHERE tenant_id=? AND provider=?",
        [new Date().toISOString(), tenantId, provider]
      );
    });
  }
}
