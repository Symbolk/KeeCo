import type { SecretsBox } from '@keeco/secrets';
import {
  CredentialError,
  credentialKey,
  credentialKeyId,
  credentialKeyScope,
  type CredentialKey
} from './key.js';
import { assertGrantPayload, type CredentialStore } from './store.js';

/** The single host database owner supplies serialization; no second database or key store. */
export interface CredentialOwnerDatabase {
  query(
    sql: string,
    params: (string | number | null)[]
  ): Promise<{ rows: Record<string, unknown>[] }>;
  transaction(statements: { sql: string; params?: (string | number | null)[] }[]): Promise<unknown>;
  coordinate<T>(key: string, work: () => Promise<T>): Promise<T>;
  migrate(
    domain: string,
    version: number,
    statements: { sql: string; params?: (string | number | null)[] }[]
  ): Promise<void>;
}

/** Uses the same AES-GCM envelope and row-bound AAD as the server store. */
export class SqliteCredentialStore implements CredentialStore {
  private constructor(
    private readonly db: CredentialOwnerDatabase,
    private readonly box: SecretsBox
  ) {}

  static async open(db: CredentialOwnerDatabase, box: SecretsBox): Promise<SqliteCredentialStore> {
    await db.migrate('credentials', 1, [
      {
        sql: `CREATE TABLE credential_records (
      tenant_id TEXT NOT NULL, scope TEXT NOT NULL, record_id TEXT NOT NULL,
      sealed_payload TEXT NOT NULL, updated_at TEXT NOT NULL,
      PRIMARY KEY (tenant_id, scope, record_id))`
      }
    ]);
    return new SqliteCredentialStore(db, box);
  }

  private aad(tenantId: string, key: CredentialKey): Buffer {
    return Buffer.from(`credential-record\0${tenantId}\0${key}`, 'utf8');
  }

  private open(row: Record<string, unknown>): unknown {
    try {
      const key = credentialKey(String(row['scope']), String(row['record_id']));
      return assertGrantPayload(
        JSON.parse(
          this.box.decrypt(String(row['sealed_payload']), this.aad(String(row['tenant_id']), key))
        )
      );
    } catch {
      throw new CredentialError('credential_unreadable', 'Credential record could not be opened.');
    }
  }

  async readRecord(tenantId: string, key: CredentialKey): Promise<unknown | undefined> {
    const row = (
      await this.db.query(
        'SELECT * FROM credential_records WHERE tenant_id=? AND scope=? AND record_id=?',
        [tenantId, credentialKeyScope(key), credentialKeyId(key)]
      )
    ).rows[0];
    return row ? this.open(row) : undefined;
  }

  async describeRecord(tenantId: string, key: CredentialKey) {
    const result = await this.db.query(
      'SELECT 1 FROM credential_records WHERE tenant_id=? AND scope=? AND record_id=?',
      [tenantId, credentialKeyScope(key), credentialKeyId(key)]
    );
    return { configured: result.rows.length > 0, writable: true };
  }

  async listRecords(tenantId: string) {
    const result = await this.db.query(
      'SELECT scope, record_id FROM credential_records WHERE tenant_id=? ORDER BY scope, record_id',
      [tenantId]
    );
    return result.rows.map((row) => ({
      key: credentialKey(String(row['scope']), String(row['record_id']))
    }));
  }

  async modifyRecord(
    tenantId: string,
    key: CredentialKey,
    mutate: (current: unknown | undefined) => Promise<unknown | undefined> | unknown | undefined
  ): Promise<unknown | undefined> {
    return this.db.coordinate(`credential:${tenantId}:${key}`, async () => {
      const current = await this.readRecord(tenantId, key);
      const next = await mutate(current);
      if (next === undefined) return current;
      const payload = assertGrantPayload(next);
      const sealed = this.box.encrypt(JSON.stringify(payload), this.aad(tenantId, key));
      await this.db.transaction([
        {
          sql: `INSERT INTO credential_records (tenant_id, scope, record_id, sealed_payload, updated_at) VALUES (?,?,?,?,?)
          ON CONFLICT (tenant_id, scope, record_id) DO UPDATE SET sealed_payload=excluded.sealed_payload, updated_at=excluded.updated_at`,
          params: [
            tenantId,
            credentialKeyScope(key),
            credentialKeyId(key),
            sealed,
            new Date().toISOString()
          ]
        }
      ]);
      return payload;
    });
  }

  async deleteRecord(tenantId: string, key: CredentialKey): Promise<void> {
    await this.db.coordinate(`credential:${tenantId}:${key}`, async () => {
      await this.db.transaction([
        {
          sql: 'DELETE FROM credential_records WHERE tenant_id=? AND scope=? AND record_id=?',
          params: [tenantId, credentialKeyScope(key), credentialKeyId(key)]
        }
      ]);
    });
  }

  async readSole(key: CredentialKey) {
    const result = await this.db.query(
      'SELECT * FROM credential_records WHERE scope=? AND record_id=?',
      [credentialKeyScope(key), credentialKeyId(key)]
    );
    if (result.rows.length > 1)
      throw new CredentialError(
        'credential_ambiguous',
        'More than one credential record matches this key.'
      );
    const row = result.rows[0];
    return row ? { tenantId: String(row['tenant_id']), payload: this.open(row) } : undefined;
  }
}
