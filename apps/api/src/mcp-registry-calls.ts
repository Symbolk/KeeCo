import type { Pool } from 'pg';
import type { SqliteDatabase } from '@keeco/storage';
import type { StandardActor } from '@keeco/plugin-platform';
import type { McpOutboundCall } from '@keeco/contracts';
import type { InstalledMcpOwner } from '@keeco/protocol-mcp';

/** Only dispatch metadata crosses into the directory. Tool arguments, receipts
 * and memory documents remain with their existing owners. */
export async function recentRegistryCalls(
  db: SqliteDatabase | Pool | null,
  connections: InstalledMcpOwner | undefined | null,
  workspaceId: string,
  actor: StandardActor
): Promise<McpOutboundCall[]> {
  const external =
    (await connections?.recentCalls({ ...actor, workspaceId, source: 'http-session' })) ?? [];
  if (!db) return external;
  const sqlite = 'coordinate' in db;
  const field = (column: string, ...path: string[]) =>
    sqlite
      ? 'json_extract(' + column + ", '$." + path.join('.') + "')"
      : column + "#>>'{" + path.join(',') + "}'";
  const [tenant, workspace, kind, subject] = sqlite
    ? ['?', '?', '?', '?']
    : ['$1', '$2', '$3', '$4'];
  const scope = [actor.tenantId, workspaceId, actor.subjectKind, actor.subjectId];
  const capability =
    'COALESCE(' + field('c.intent', 'executionPin', 'capability') + ',c.provider_or_tool)';
  // The native harness and the scheduled executor have separate ledgers.
  // A correlation supersedes a scheduled call with the same trusted run/call.
  const query = `WITH owned AS (
    SELECT r.id,r.session_id,${field('r.binding', 'agent', 'agentId')} AS agent,${field('r.input', 'principal', 'source')} AS source
    FROM agent_runs r WHERE r.tenant_id=${tenant} AND r.workspace_id=${workspace}
    AND ${field('r.input', 'principal', 'subject', 'kind')}=${kind} AND ${field('r.input', 'principal', 'subject', 'id')}=${subject}
  ), calls AS (
    SELECT c.call_id AS id,c.run_id,${capability} AS tool,COALESCE(${field('c.receipt', 'outcome')},c.dispatch_state) AS state,
      c.intent_recorded_at AS at FROM agent_call_correlations c JOIN owned ON owned.id=c.run_id
    WHERE c.kind='tool' AND ${capability} IN ('memory.read','memory.write')
    UNION ALL
    SELECT c.id,c.run_id,c.capability_id,c.status,c.created_at FROM agent_calls c JOIN owned ON owned.id=c.run_id
    WHERE c.kind='tool' AND c.capability_id IN ('memory.read','memory.write') AND NOT EXISTS (
      SELECT 1 FROM agent_call_correlations n WHERE n.run_id=c.run_id AND n.call_id=c.id)
  )
  SELECT calls.id,calls.id AS "callId",run_id AS "runId",'keeco.memory' AS "connectionId",tool,state,at,
    owned.session_id AS "sessionId",owned.agent AS "agentId",owned.source AS "callerSource"
  FROM calls JOIN owned ON owned.id=calls.run_id ORDER BY at DESC,calls.id DESC LIMIT 100`;
  const result = sqlite
    ? await db.query(query, scope)
    : await db.query<McpOutboundCall>(query, scope);
  const native = (result.rows as unknown as McpOutboundCall[]).map((row) => ({
    ...row,
    at: new Date(row.at).toISOString()
  }));
  return [...external, ...native]
    .sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id))
    .slice(0, 100);
}
