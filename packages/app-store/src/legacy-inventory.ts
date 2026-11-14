import type { AppStoreDatabase as SqliteDatabase } from './portable-database.js';
import { newEntityId } from '@keeco/ids';
import type { AppStoreOwner, AppStoreInstallation } from '@keeco/contracts';
import type { SqliteStatement } from '@keeco/storage';

export interface AppStoreLegacyFacts {
  sources: string[];
  events: { id: string; sourceId: string }[];
  projectId: string | null;
  todos?: never;
}
export interface TodosLegacyFacts {
  domain: 'todos';
  todos: string[];
  sources?: never;
  events?: never;
  projectId?: never;
}
export interface NotificationsLegacyFacts {
  domain: 'notifications';
  notifications: { id: string; readAt: string | null }[];
}
export interface FilesLegacyFacts {
  domain: 'files';
  catalog: unknown[];
  documents?: unknown[];
  attachments?: unknown[];
  receipts: unknown[];
}
export const appStoreLegacySchema: SqliteStatement[] = [
  {
    sql: `CREATE TABLE store_legacy_migrations (
    id TEXT PRIMARY KEY, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL, item_id TEXT NOT NULL REFERENCES store_items(id),
    source_identity TEXT NOT NULL, source_key TEXT NOT NULL, cutoff TEXT NOT NULL,
    facts_json TEXT NOT NULL, phase TEXT NOT NULL CHECK(phase IN ('none','retained','managed')),
    managed_installation_id TEXT, managed_control_revision INTEGER,
    UNIQUE(owner_kind,owner_id,item_id))`
  },
  {
    sql: `CREATE TABLE store_legacy_migration_events (
    id TEXT PRIMARY KEY, migration_id TEXT NOT NULL REFERENCES store_legacy_migrations(id),
    phase TEXT NOT NULL, installation_id TEXT, control_revision INTEGER, created_at TEXT NOT NULL)`
  },
  {
    sql: `CREATE TRIGGER store_legacy_facts_immutable BEFORE UPDATE OF id,owner_kind,owner_id,item_id,source_identity,source_key,cutoff,facts_json ON store_legacy_migrations BEGIN SELECT RAISE(ABORT,'app_store_history_immutable'); END`
  },
  {
    sql: `CREATE TRIGGER store_legacy_managed_final BEFORE UPDATE OF phase ON store_legacy_migrations WHEN OLD.phase='managed' AND NEW.phase<>'managed' BEGIN SELECT RAISE(ABORT,'app_store_history_immutable'); END`
  },
  ...['UPDATE', 'DELETE'].map((operation) => ({
    sql: `CREATE TRIGGER store_legacy_event_${operation.toLowerCase()} BEFORE ${operation} ON store_legacy_migration_events BEGIN SELECT RAISE(ABORT,'app_store_history_immutable'); END`
  }))
];
/** Appended to the same authoritative complete/control batch. No second readiness state. */
export function manageLegacyStatements(
  installation: AppStoreInstallation,
  at: string
): { sql: string; params: (string | number | null)[] }[] {
  const predicate = `owner_kind=? AND owner_id=? AND item_id=? AND phase<>'managed'
    AND EXISTS (SELECT 1 FROM plugin_resource_source_items s WHERE s.item_id=plugin_resource_legacy_migrations.item_id
      AND s.owner_kind=plugin_resource_legacy_migrations.owner_kind AND s.owner_id=plugin_resource_legacy_migrations.owner_id
      AND s.source_identity=plugin_resource_legacy_migrations.source_identity AND s.source_key=plugin_resource_legacy_migrations.source_key)`;
  const owner = [installation.owner.kind, installation.owner.id, installation.itemId];
  return [
    {
      sql: `INSERT INTO plugin_resource_legacy_migration_events(id,migration_id,phase,installation_id,control_revision,created_at)
      SELECT ?,id,'managed',?,?,? FROM plugin_resource_legacy_migrations WHERE ${predicate}`,
      params: [newEntityId(), installation.id, installation.controlRevision, at, ...owner]
    },
    {
      sql: `UPDATE plugin_resource_legacy_migrations SET phase='managed',managed_installation_id=?,managed_control_revision=? WHERE ${predicate}`,
      params: [installation.id, installation.controlRevision, ...owner]
    }
  ];
}
/** Startup inventory only. Caller supplies facts read from the real owner domain before serving. */
export class SqliteAppStoreLegacyInventory {
  constructor(private readonly db: SqliteDatabase) {}
  async capture(
    owner: AppStoreOwner,
    itemId: string,
    facts: AppStoreLegacyFacts | TodosLegacyFacts | NotificationsLegacyFacts | FilesLegacyFacts
  ) {
    const sourceKey = 'domain' in facts ? facts.domain : 'agenda';
    await this.db.coordinate('app-store:catalog', async () => {
      const prior =
        sourceKey === 'files'
          ? await this.read(owner, itemId, 'files')
          : sourceKey === 'notifications'
            ? await this.read(owner, itemId, 'notifications')
            : sourceKey === 'todos'
              ? await this.read(owner, itemId, 'todos')
              : await this.read(owner, itemId);
      if (prior) return;
      const source = (
        await this.db.query(
          `SELECT * FROM plugin_resource_source_items WHERE owner_kind=? AND owner_id=? AND item_id=? AND source_identity='keeco.native-descriptions' AND source_key=?`,
          [owner.kind, owner.id, itemId, sourceKey]
        )
      ).rows[0];
      if (!source) throw new Error('app_store_source_drift');
      const installed = (
        await this.db.query(
          `SELECT i.record_json FROM plugin_resource_installations i WHERE i.owner_kind=? AND i.owner_id=? AND i.item_id=?
            AND (json_extract(i.record_json,'$.effectiveRevisionId') IS NOT NULL
              OR json_extract(i.record_json,'$.desiredState')<>'enabled'
              OR EXISTS(SELECT 1 FROM plugin_resource_install_operations o WHERE o.installation_id=i.id
                AND (json_extract(o.record_json,'$.action') IN ('disable','uninstall') OR o.phase='succeeded')))
            ORDER BY i.rowid LIMIT 1`,
          [owner.kind, owner.id, itemId]
        )
      ).rows[0];
      const installation = installed
        ? (JSON.parse(String(installed['record_json'])) as AppStoreInstallation)
        : null;
      const everManaged = installation !== null;
      const phase = everManaged
        ? 'managed'
        : (
              'domain' in facts
                ? facts.domain === 'todos'
                  ? facts.todos.length
                  : facts.domain === 'files'
                    ? facts.catalog.length ||
                      facts.receipts.length ||
                      facts.documents?.length ||
                      facts.attachments?.length
                    : facts.notifications.length
                : facts.sources.length || facts.events.length || facts.projectId
            )
          ? 'retained'
          : 'none';
      const id = newEntityId(),
        at = new Date().toISOString();
      await this.db.transaction([
        {
          sql: `INSERT INTO plugin_resource_legacy_migrations(id,owner_kind,owner_id,item_id,source_identity,source_key,cutoff,facts_json,phase,managed_installation_id,managed_control_revision) VALUES(?,?,?,?,'keeco.native-descriptions',?,?,?,?,?,?)`,
          params: [
            id,
            owner.kind,
            owner.id,
            itemId,
            sourceKey,
            at,
            JSON.stringify(facts),
            phase,
            everManaged ? installation!.id : null,
            everManaged ? installation!.controlRevision : null
          ]
        },
        {
          sql: `INSERT INTO plugin_resource_legacy_migration_events(id,migration_id,phase,installation_id,control_revision,created_at) VALUES(?,?,?,?,?,?)`,
          params: [
            newEntityId(),
            id,
            phase,
            everManaged ? installation!.id : null,
            everManaged ? installation!.controlRevision : null,
            at
          ]
        }
      ]);
    });
  }
  read(
    owner: AppStoreOwner,
    itemId: string
  ): Promise<{ phase: 'none' | 'retained' | 'managed'; facts: AppStoreLegacyFacts } | null>;
  read(
    owner: AppStoreOwner,
    itemId: string,
    domain: 'todos'
  ): Promise<{ phase: 'none' | 'retained' | 'managed'; facts: TodosLegacyFacts } | null>;
  read(
    owner: AppStoreOwner,
    itemId: string,
    domain: 'notifications'
  ): Promise<{ phase: 'none' | 'retained' | 'managed'; facts: NotificationsLegacyFacts } | null>;
  read(
    owner: AppStoreOwner,
    itemId: string,
    domain: 'files'
  ): Promise<{ phase: 'none' | 'retained' | 'managed'; facts: FilesLegacyFacts } | null>;
  async read(
    owner: AppStoreOwner,
    itemId: string,
    domain: 'agenda' | 'todos' | 'notifications' | 'files' = 'agenda'
  ) {
    const row = (
      await this.db.query(
        'SELECT * FROM plugin_resource_legacy_migrations WHERE owner_kind=? AND owner_id=? AND item_id=?',
        [owner.kind, owner.id, itemId]
      )
    ).rows[0];
    if (row && String(row['source_key']) !== domain) throw new Error('app_store_source_drift');
    return row
      ? {
          phase: String(row['phase']) as 'none' | 'retained' | 'managed',
          facts: JSON.parse(String(row['facts_json'])) as
            AppStoreLegacyFacts | TodosLegacyFacts | NotificationsLegacyFacts | FilesLegacyFacts
        }
      : null;
  }
}

export function manageLegacyPgStatements(installation: AppStoreInstallation, at: string) {
  return manageLegacyStatements(installation, at).map((statement) => {
    let index = 0;
    return { ...statement, sql: statement.sql.replace(/\?/g, () => `$${++index}`) };
  });
}
