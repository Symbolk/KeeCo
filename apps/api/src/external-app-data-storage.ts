import type { Pool } from 'pg';
import type { CredentialMutationReader, CredentialOwnerDatabase } from '@keeco/credentials';
import {
  externalAppResourceHash as resourceHash,
  EXTERNAL_APP_DATA_PAGE_SIZE,
  type ExternalAppDataStorage,
  type ExternalAppDataPosition,
  type ExternalAppDataRow
} from './external-app-data.js';

/** Container metadata carries installation and private partition IDs only.
 * Resource names/paths are not retained as plaintext in the index. */
function dataRows(rows: Record<string, unknown>[]): ExternalAppDataRow[] {
  return rows.map((row) => ({
    partition: String(row.partition_id),
    resourceHash: String(row.resource_hash),
    sealed: String(row.sealed_data)
  }));
}

const dataColumns = `(
  installation_id TEXT NOT NULL,
  partition_id TEXT NOT NULL,
  resource_hash TEXT NOT NULL,
  sealed_data TEXT NOT NULL,
  PRIMARY KEY (installation_id, partition_id, resource_hash)
)`;

export const EXTERNAL_APP_DATA_TABLE_SQL = `CREATE TABLE plugin_resource_data_records ${dataColumns}`;

export class SqliteExternalAppDataStorage implements ExternalAppDataStorage {
  private constructor(private readonly db: CredentialOwnerDatabase) {}
  static async open(db: CredentialOwnerDatabase): Promise<SqliteExternalAppDataStorage> {
    await db.migrate('external-app-data', 1, [
      { sql: `CREATE TABLE external_app_data_records ${dataColumns}` }
    ]);
    await db.migrate('plugin-resource-data', 1, [
      { sql: 'ALTER TABLE external_app_data_records RENAME TO plugin_resource_data_records' }
    ]);
    return new SqliteExternalAppDataStorage(db);
  }
  async scan(
    installationId: string,
    after: ExternalAppDataPosition | undefined,
    reader?: CredentialMutationReader
  ): Promise<ExternalAppDataRow[]> {
    const result = await (reader ?? this.db).query(
      `SELECT partition_id,resource_hash,sealed_data FROM plugin_resource_data_records WHERE installation_id=?${after ? ' AND (partition_id>? OR (partition_id=? AND resource_hash>?))' : ''} ORDER BY partition_id COLLATE BINARY,resource_hash COLLATE BINARY LIMIT ?`,
      after
        ? [
            installationId,
            after.partition,
            after.partition,
            after.resourceHash,
            EXTERNAL_APP_DATA_PAGE_SIZE
          ]
        : [installationId, EXTERNAL_APP_DATA_PAGE_SIZE]
    );
    return dataRows(result.rows);
  }
  async replace(
    installationId: string,
    row: ExternalAppDataRow,
    sealed: string,
    reader?: CredentialMutationReader
  ): Promise<void> {
    const result = await (reader ?? this.db).query(
      'UPDATE plugin_resource_data_records SET sealed_data=? WHERE installation_id=? AND partition_id=? AND resource_hash=? AND sealed_data=? RETURNING resource_hash',
      [sealed, installationId, row.partition, row.resourceHash, row.sealed]
    );
    if (result.rows.length !== 1) throw new Error('external_app_data_rotation_conflict');
  }
  async read(
    installationId: string,
    partition: string,
    resourceKey: string,
    reader?: CredentialMutationReader
  ): Promise<string | null> {
    const result = await (reader ?? this.db).query(
      'SELECT sealed_data FROM plugin_resource_data_records WHERE installation_id=? AND partition_id=? AND resource_hash=?',
      [installationId, partition, resourceHash(resourceKey)]
    );
    return result.rows[0] ? String(result.rows[0]['sealed_data']) : null;
  }
  async write(
    installationId: string,
    partition: string,
    resourceKey: string,
    sealed: string,
    reader?: CredentialMutationReader
  ): Promise<void> {
    await (reader ?? this.db).query(
      `INSERT INTO plugin_resource_data_records (installation_id,partition_id,resource_hash,sealed_data) VALUES (?,?,?,?)
       ON CONFLICT (installation_id,partition_id,resource_hash) DO UPDATE SET sealed_data=excluded.sealed_data`,
      [installationId, partition, resourceHash(resourceKey), sealed]
    );
  }
  async clear(
    installationId: string,
    partition?: string,
    reader?: CredentialMutationReader
  ): Promise<void> {
    await (reader ?? this.db).query(
      `DELETE FROM plugin_resource_data_records WHERE installation_id=?${partition === undefined ? '' : ' AND partition_id=?'}`,
      partition === undefined ? [installationId] : [installationId, partition]
    );
  }
}

/** DDL is installed by the numbered server migration, never on first request.
 * A credential transaction reader prevents acquiring a second pool connection. */
export class PgExternalAppDataStorage implements ExternalAppDataStorage {
  constructor(private readonly pool: Pool) {}
  async scan(
    installationId: string,
    after: ExternalAppDataPosition | undefined,
    reader?: CredentialMutationReader
  ): Promise<ExternalAppDataRow[]> {
    const result = await (reader ?? this.pool).query(
      `SELECT partition_id,resource_hash,sealed_data FROM plugin_resource_data_records WHERE installation_id=$1${after ? ' AND (partition_id COLLATE "C">$2 OR (partition_id=$2 AND resource_hash COLLATE "C">$3))' : ''} ORDER BY partition_id COLLATE "C",resource_hash COLLATE "C" LIMIT ${EXTERNAL_APP_DATA_PAGE_SIZE}`,
      after ? [installationId, after.partition, after.resourceHash] : [installationId]
    );
    return dataRows(result.rows);
  }
  async replace(
    installationId: string,
    row: ExternalAppDataRow,
    sealed: string,
    reader?: CredentialMutationReader
  ): Promise<void> {
    const result = await (reader ?? this.pool).query(
      'UPDATE plugin_resource_data_records SET sealed_data=$1 WHERE installation_id=$2 AND partition_id=$3 AND resource_hash=$4 AND sealed_data=$5 RETURNING resource_hash',
      [sealed, installationId, row.partition, row.resourceHash, row.sealed]
    );
    if (result.rows.length !== 1) throw new Error('external_app_data_rotation_conflict');
  }
  async read(
    installationId: string,
    partition: string,
    resourceKey: string,
    reader?: CredentialMutationReader
  ): Promise<string | null> {
    const result = await (reader ?? this.pool).query(
      'SELECT sealed_data FROM plugin_resource_data_records WHERE installation_id=$1 AND partition_id=$2 AND resource_hash=$3',
      [installationId, partition, resourceHash(resourceKey)]
    );
    return result.rows[0] ? String(result.rows[0]['sealed_data']) : null;
  }
  async write(
    installationId: string,
    partition: string,
    resourceKey: string,
    sealed: string,
    reader?: CredentialMutationReader
  ): Promise<void> {
    await (reader ?? this.pool).query(
      `INSERT INTO plugin_resource_data_records (installation_id,partition_id,resource_hash,sealed_data) VALUES ($1,$2,$3,$4)
       ON CONFLICT (installation_id,partition_id,resource_hash) DO UPDATE SET sealed_data=excluded.sealed_data`,
      [installationId, partition, resourceHash(resourceKey), sealed]
    );
  }
  async clear(
    installationId: string,
    partition?: string,
    reader?: CredentialMutationReader
  ): Promise<void> {
    await (reader ?? this.pool).query(
      `DELETE FROM plugin_resource_data_records WHERE installation_id=$1${partition === undefined ? '' : ' AND partition_id=$2'}`,
      partition === undefined ? [installationId] : [installationId, partition]
    );
  }
}
