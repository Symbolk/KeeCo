import type { McpConfiguredPeer, McpFramework, McpRegisteredSource } from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';
import type { SqliteDatabase } from '@keeco/storage';

/** Only the approved inventory and a reference to KeeCo's normal connector belong here. */
export async function openFrameworkMcpRegistry(db: SqliteDatabase) {
  await db.migrate('framework-mcp-sources', 1, [
    {
      sql: `CREATE TABLE framework_mcp_sources (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, framework TEXT NOT NULL, name TEXT NOT NULL,
      transport TEXT NOT NULL, origin TEXT, enabled INTEGER NOT NULL, installation TEXT,
      UNIQUE(owner,framework,name))`
    }
  ]);
  return {
    async list(owner: string): Promise<McpRegisteredSource[]> {
      const { rows } = await db.query(
        'SELECT id,framework,name,transport,origin,enabled,installation FROM framework_mcp_sources WHERE owner=? ORDER BY name,framework',
        [owner]
      );
      return rows.map((row) => ({
        id: String(row.id),
        framework: row.framework as McpFramework,
        name: String(row.name),
        transport: row.transport as McpConfiguredPeer['transport'],
        enabled: row.enabled === 1,
        ...(row.origin ? { origin: String(row.origin) } : {}),
        ...(row.installation ? { installationId: String(row.installation) } : {})
      }));
    },
    async replace(
      owner: string,
      framework: McpFramework,
      sources: (McpConfiguredPeer & { installationId?: string })[]
    ) {
      await db.transaction([
        {
          sql: 'DELETE FROM framework_mcp_sources WHERE owner=? AND framework=? AND name NOT IN (SELECT value FROM json_each(?))',
          params: [owner, framework, JSON.stringify(sources.map((s) => s.name))]
        },
        ...sources.map((s) => ({
          sql: `INSERT INTO framework_mcp_sources (id,owner,framework,name,transport,origin,enabled,installation)
              VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(owner,framework,name) DO UPDATE SET
              transport=excluded.transport,origin=excluded.origin,enabled=excluded.enabled,installation=excluded.installation`,
          params: [
            newEntityId(),
            owner,
            framework,
            s.name,
            s.transport,
            s.origin ?? null,
            Number(s.enabled),
            s.installationId ?? null
          ]
        }))
      ]);
    }
  };
}
