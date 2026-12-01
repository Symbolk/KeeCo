import type { SqliteDatabase, SqliteStatement } from '@keeco/storage';
import { isPublicHost } from '../network-hosts.js';

export const cdnSettingsLock = 'knowledge-subscription-cdn-hosts';
export const cdnTable = 'knowledge_subscription_cdn_hosts';
export type CdnStore = Pick<SqliteDatabase, 'migrate' | 'query' | 'transaction' | 'coordinate'>;

export function insertCdn(host: string, sourceName: string | null): SqliteStatement {
  return {
    sql: `INSERT INTO ${cdnTable}(host,source_name) VALUES(?,?) ON CONFLICT(host) DO NOTHING`,
    params: [host, sourceName]
  };
}

/** Record a host with the custom source it belongs to, without displacing an
 *  attribution an earlier save already made. A host shared by two sources keeps
 *  its first attribution rather than flip-flopping between them. */
export function upsertCdnWithSource(host: string, sourceName: string): SqliteStatement {
  return {
    sql: `INSERT INTO ${cdnTable}(host,source_name) VALUES(?,?)
      ON CONFLICT(host) DO UPDATE SET source_name=excluded.source_name
      WHERE ${cdnTable}.source_name IS NULL`,
    params: [host, sourceName]
  };
}

export async function initializeCdnSettings(db: CdnStore) {
  await db.migrate(cdnSettingsLock, 1, [
    { sql: `CREATE TABLE ${cdnTable} (host TEXT PRIMARY KEY, source_name TEXT)` }
  ]);
  await db.coordinate(cdnSettingsLock, async () => {
    const { rows } = await db.query(
      "SELECT value FROM knowledge_subscription_host_settings WHERE key='networkHosts'"
    );
    if (!rows[0]) return;
    const previous = String(rows[0].value)
      .split('\n')
      .map((host) => host.trim().toLowerCase());
    await db.transaction([
      ...previous.filter(isPublicHost).map((host) => insertCdn(host, null)),
      { sql: "DELETE FROM knowledge_subscription_host_settings WHERE key='networkHosts'" }
    ]);
  });
}
