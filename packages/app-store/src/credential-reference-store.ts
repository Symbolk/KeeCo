import type { Pool } from 'pg';
import type { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import type { AppStoreOwner } from '@keeco/contracts';
import { AppStoreError } from './catalog.js';
import {
  credentialReferenceInput,
  type AppStoreCredentialReference,
  type AppStoreCredentialReferenceInput,
  type AppStoreCredentialReferenceStore
} from './credential-references.js';
import {
  sqliteCredentialReferenceSchema,
  sqliteCredentialReferenceIdentitySchema
} from './credential-reference-schema.js';

type Query = (
  sql: string,
  params: (string | null)[]
) => Promise<{ rows: Record<string, unknown>[] }>;
function record(row: Record<string, unknown>): AppStoreCredentialReference {
  const externalIdentity =
    row['external_identity_json'] == null
      ? undefined
      : JSON.parse(String(row['external_identity_json']));
  const value = {
    ...(externalIdentity === undefined ? {} : { externalIdentity }),
    id: String(row['id']),
    owner: { kind: row['owner_kind'] as AppStoreOwner['kind'], id: String(row['owner_id']) },
    tenantId: String(row['tenant_id']),
    scope: row['scope'] as AppStoreCredentialReference['scope'],
    recordId: String(row['record_id']),
    authority: {
      kind: row['authority_kind'] as AppStoreCredentialReference['authority']['kind'],
      id: String(row['authority_id'])
    },
    audience: {
      itemId: String(row['item_id']),
      configurationKey: String(row['configuration_key'])
    },
    createdAt: String(row['created_at']),
    revokedAt: row['revoked_at'] === null ? null : String(row['revoked_at'])
  };
  const { id: _id, createdAt: _createdAt, revokedAt: _revokedAt, ...input } = value;
  return {
    ...credentialReferenceInput(input),
    id: value.id,
    createdAt: value.createdAt,
    revokedAt: value.revokedAt
  };
}
class ReferenceStore implements AppStoreCredentialReferenceStore {
  constructor(private readonly query: Query) {}
  async get(owner: AppStoreOwner, id: string) {
    const row = (
      await this.query(
        `SELECT * FROM store_credential_references WHERE owner_kind=? AND owner_id=? AND id=?`,
        [owner.kind, owner.id, id]
      )
    ).rows[0];
    return row ? record(row) : null;
  }
  async issue(input: AppStoreCredentialReferenceInput) {
    const data = credentialReferenceInput(input);
    const values = [
      data.owner.kind,
      data.owner.id,
      data.tenantId,
      data.scope,
      data.recordId,
      data.authority.kind,
      data.authority.id,
      data.audience.itemId,
      data.audience.configurationKey
    ];
    const identity = data.externalIdentity ? JSON.stringify(data.externalIdentity) : null;
    const inserted = (
      await this.query(
        `INSERT INTO store_credential_references
      (id,owner_kind,owner_id,tenant_id,scope,record_id,authority_kind,authority_id,item_id,configuration_key,created_at,external_identity_json)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING *`,
        [newEntityId(), ...values, new Date().toISOString(), identity]
      )
    ).rows[0];
    const existing =
      inserted ??
      (
        await this.query(
          `SELECT * FROM store_credential_references
      WHERE owner_kind=? AND owner_id=? AND tenant_id=? AND scope=? AND record_id=?
      AND authority_kind=? AND authority_id=? AND item_id=? AND configuration_key=? AND revoked_at IS NULL`,
          values
        )
      ).rows[0];
    if (!existing || (existing['external_identity_json'] ?? null) !== identity)
      throw new AppStoreError('app_store_operation_stale');
    return record(existing);
  }
  async revoke(owner: AppStoreOwner, id: string) {
    await this.query(
      `UPDATE store_credential_references SET revoked_at=?
      WHERE owner_kind=? AND owner_id=? AND id=? AND revoked_at IS NULL`,
      [new Date().toISOString(), owner.kind, owner.id, id]
    );
    return this.get(owner, id);
  }
}
export class SqliteAppStoreCredentialReferences extends ReferenceStore {
  static async open(db: SqliteDatabase) {
    const version = Number(
      (
        await db.query('SELECT version FROM keeco_schema_versions WHERE domain=?', [
          'app-store-credential-references'
        ])
      ).rows[0]?.['version'] ?? 0
    );
    if (version === 2) {
      // Earlier workspace builds applied this exact extension as v2. Verify
      // its recorded checksum without replaying v1 or adding the column twice.
      // Keep that applied history intact; unknown newer versions still fail.
      await db.migrate(
        'app-store-credential-references',
        2,
        sqliteCredentialReferenceIdentitySchema
      );
    } else {
      await db.migrate('app-store-credential-references', 1, sqliteCredentialReferenceSchema);
      await db.migrate('app-store-credential-identity', 1, sqliteCredentialReferenceIdentitySchema);
    }
    return new SqliteAppStoreCredentialReferences((sql, params) => db.query(sql, params));
  }
}
/** Expects the root-owned migration; construction does not mutate schema. */
export class PgAppStoreCredentialReferences extends ReferenceStore {
  constructor(pool: Pick<Pool, 'query'>) {
    super(async (sql, params) => {
      let position = 0;
      return pool.query(
        sql.replace(/\?/g, () => `$${++position}`),
        params
      );
    });
  }
}
