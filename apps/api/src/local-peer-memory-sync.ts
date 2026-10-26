import { PeerTrustError } from '@keeco/identity';
import type { SyncDomainQuery, SyncScope } from '@keeco/session';
import type { ScopedMemoryActor } from '@keeco/execution-plane';
import type { SqliteCoreMemory } from '@keeco/plugins/builtin/memory';

/** Storage projection only: scope visibility is resolved by the current neutral memory owner. */
export function localPeerMemorySync(options: {
  query: SyncDomainQuery;
  core(): SqliteCoreMemory<ScopedMemoryActor> | undefined;
  actor(): Promise<{ tenantId: string; userId: string; accountId?: string } | null>;
}) {
  const actor = async () => {
    const current = await options.actor();
    if (!current?.accountId) throw new PeerTrustError('peer_local_auth_required', 401);
    return current;
  };
  return {
    query: async (sql: string, params: readonly (string | number | null)[]) => {
      if (!sql.includes('FROM memory_records')) return options.query(sql, params);
      const current = await actor();
      // The SQLite owner stores the exact same record in facts; do not revive a former memory service.
      const projection = `WITH peer_memory_projection AS (SELECT id, ? AS tenant_id, scope_kind, scope_id,
        json_extract(facts,'$.title') AS title, revision,
        json_extract(facts,'$.enabled') AS enabled, json_extract(facts,'$.deleted') AS deleted,
        CAST(ROUND(unixepoch(json_extract(facts,'$.updatedAt'),'subsec')*1000) AS INTEGER) AS updated_at
        FROM memory_records) `;
      return options.query(
        projection + sql.replaceAll('FROM memory_records', 'FROM peer_memory_projection'),
        [current.tenantId, ...params]
      );
    },
    memory: {
      visibleScopes: async (scope: SyncScope) => {
        const current = await actor();
        if (
          scope.tenantId !== current.tenantId ||
          scope.principal.type !== 'user' ||
          scope.principal.id !== current.userId
        )
          return [];
        const core = options.core();
        if (!core) throw new PeerTrustError('peer_sync_memory_unavailable', 503);
        return core.scopes({ user: { id: current.userId, tenantId: current.tenantId } });
      }
    }
  };
}
