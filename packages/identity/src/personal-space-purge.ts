import { newEntityId } from '@keeco/ids';
import type { PoolClient } from 'pg';

export class PersonalSpaceBusyError extends Error {
  constructor() {
    super('Personal space still has active work or uploads; retry after they stop');
  }
}
export interface PersonalSpaceDeletion {
  id: string;
  status: 'pending_bytes' | 'completed';
}
interface ForeignKey {
  child: string;
  parent: string;
  columns: string[];
  parent_columns: string[];
}
const identifier = (value: string) => `"${value.replaceAll('"', '""')}"`;

/**
 * Same-database cleanup under the identity purge transaction. All tenant-owned
 * rows and dependent child rows are removed in FK order; constraints stay on.
 * External bytes are recorded durably before their metadata disappears.
 */
export async function purgePersonalBusinessData(
  client: PoolClient,
  tenantId: string,
  accountId: string | null
): Promise<PersonalSpaceDeletion> {
  // Transaction-local exception permits DELETE only; INSERT/UPDATE guards stay active.
  await client.query("SET LOCAL keeco.purge = 'on'");
  const columns = await client.query<{ table_name: string; column_name: string }>(
    `SELECT rel.relname AS table_name, col.attname AS column_name
     FROM pg_catalog.pg_namespace ns
     JOIN pg_catalog.pg_class rel ON rel.relnamespace = ns.oid
     JOIN pg_catalog.pg_attribute col ON col.attrelid = rel.oid
     WHERE ns.nspname = current_schema() AND rel.relkind IN ('r', 'p')
       AND rel.relpersistence <> 't' AND col.attnum > 0 AND NOT col.attisdropped
       AND (pg_has_role(rel.relowner, 'USAGE')
         OR has_column_privilege(rel.oid, col.attnum, 'SELECT, INSERT, UPDATE, REFERENCES'))`
  );
  const allTables = new Set(columns.rows.map((row) => row.table_name));
  const tenantTables = new Set(
    columns.rows
      .filter((row) => row.column_name === 'tenant_id' && !row.table_name.startsWith('identity_'))
      .map((row) => row.table_name)
  );
  const foreignKeys = (
    await client.query<ForeignKey>(
      `SELECT child.relname AS child, parent.relname AS parent,
       array_agg(ca.attname::text ORDER BY k.n) AS columns,
       array_agg(pa.attname::text ORDER BY k.n) AS parent_columns
     FROM pg_constraint f JOIN pg_class child ON child.oid = f.conrelid
     JOIN pg_class parent ON parent.oid = f.confrelid
     CROSS JOIN LATERAL unnest(f.conkey, f.confkey) WITH ORDINALITY k(c,p,n)
     JOIN pg_attribute ca ON ca.attrelid=f.conrelid AND ca.attnum=k.c
     JOIN pg_attribute pa ON pa.attrelid=f.confrelid AND pa.attnum=k.p
     WHERE f.contype='f' AND f.connamespace=current_schema()::regnamespace
     GROUP BY f.oid, child.relname, parent.relname`
    )
  ).rows;
  // Declared relationships in older modules without SQL foreign keys.
  const extra: ForeignKey[] = [
    { child: 'agent_outbox', parent: 'agent_runs', columns: ['run_id'], parent_columns: ['id'] },
    {
      child: 'embedded_knowledge_datasets',
      parent: 'knowledge_bases',
      columns: ['id'],
      parent_columns: ['engine_dataset_id']
    },
    {
      child: 'embedded_knowledge_documents',
      parent: 'embedded_knowledge_datasets',
      columns: ['dataset_id'],
      parent_columns: ['id']
    },
    {
      child: 'embedded_knowledge_chunks',
      parent: 'embedded_knowledge_datasets',
      columns: ['dataset_id'],
      parent_columns: ['id']
    }
  ];
  foreignKeys.push(...extra.filter((fk) => allTables.has(fk.child) && allTables.has(fk.parent)));
  const selected = new Set([...tenantTables, 'mcp_intents', 'usage_outbox']);
  for (;;) {
    const before = selected.size;
    for (const fk of foreignKeys)
      if (selected.has(fk.parent) && !fk.child.startsWith('identity_')) selected.add(fk.child);
    if (selected.size === before) break;
  }
  // Prevent writes between the active-work check and deletion. Stable order
  // avoids purge/purge deadlocks. This is intentionally a short transaction.
  await client.query(
    `LOCK TABLE ${[...selected].sort().map(identifier).join(', ')} IN SHARE ROW EXCLUSIVE MODE`
  );
  const active = await client.query(
    `SELECT 1 FROM agent_runs WHERE tenant_id=$1 AND status NOT IN ('succeeded','failed','canceled')
     UNION ALL SELECT 1 FROM artifacts WHERE tenant_id=$1 AND status IN ('uploading','verifying')
     UNION ALL SELECT 1 FROM mcp_intents WHERE facts->'scope'->>0=$1 AND facts->>'state' IN ('intended','sent','input-required')
     UNION ALL SELECT 1 FROM a2a_outbound_intents WHERE tenant_id=$1 AND state NOT IN ('terminal','refused','unknown')
     UNION ALL SELECT 1 FROM capability_conversion_jobs WHERE tenant_id=$1 AND status NOT IN ('completed','failed','cancelled')
     ${allTables.has('automation_runs') ? "UNION ALL SELECT 1 FROM automation_runs WHERE tenant_id=$1 AND (status='running' OR (status='pending' AND attempts>0))" : ''} LIMIT 1`,
    [tenantId]
  );
  if (active.rowCount) throw new PersonalSpaceBusyError();
  // Remote engines must confirm their own deletion; do not erase their last reference.
  const external = await client.query(
    `SELECT 1 FROM knowledge_bases WHERE tenant_id=$1 AND engine_type NOT IN ('','embedded') LIMIT 1`,
    [tenantId]
  );
  if (external.rowCount) throw new PersonalSpaceBusyError();
  const artifacts = await client.query<{ id: string; blob_key: string | null }>(
    'SELECT id, blob_key FROM artifacts WHERE tenant_id=$1',
    [tenantId]
  );
  const traces = await client.query<{ archive_key: string }>(
    'SELECT archive_key FROM trace_archive_ledger WHERE tenant_id=$1',
    [tenantId]
  );
  const artifactKeys = [
    ...new Set(artifacts.rows.flatMap((row) => (row.blob_key ? [row.blob_key] : [])))
  ];
  const traceKeys = [...new Set(traces.rows.map((row) => row.archive_key))];
  const stagingIds = artifacts.rows.map((row) => row.id);
  const deletion: PersonalSpaceDeletion = {
    id: newEntityId(),
    status:
      artifactKeys.length || traceKeys.length || stagingIds.length ? 'pending_bytes' : 'completed'
  };
  await client.query(
    `INSERT INTO personal_space_deletions (id,target_tenant_id,status,artifact_keys,staging_ids,trace_keys,completed_at,target_account_id)
     VALUES ($1,$2,$3,$4,$5,$6,CASE WHEN $3='completed' THEN now() ELSE NULL END,$7)`,
    [
      deletion.id,
      tenantId,
      deletion.status,
      JSON.stringify(artifactKeys),
      JSON.stringify(stagingIds),
      JSON.stringify(traceKeys),
      accountId
    ]
  );
  await client.query("SELECT set_config('keeco.purge_receipt', $1, true)", [deletion.id]);
  const predicate = (table: string, alias: string, path: string[] = []): string => {
    if (table === 'mcp_intents') return `${alias}.facts->'scope'->>0 = $1`;
    if (table === 'usage_outbox') return `${alias}.event->>'tenantId' = $1`;
    if (tenantTables.has(table)) return `${alias}.tenant_id = $1`;
    if (path.includes(table)) throw new Error(`Cyclic deletion ownership: ${table}`);
    const parents = foreignKeys.filter(
      (fk) => fk.child === table && selected.has(fk.parent) && fk.child !== fk.parent
    );
    return (
      parents
        .map((fk, index) => {
          const parentAlias = `${alias}_${index}`;
          return `EXISTS (SELECT 1 FROM ${identifier(fk.parent)} ${parentAlias} WHERE ${fk.columns.map((column, i) => `${alias}.${identifier(column)} = ${parentAlias}.${identifier(fk.parent_columns[i]!)}`).join(' AND ')} AND (${predicate(fk.parent, parentAlias, [...path, table])}))`;
        })
        .join(' OR ') || 'false'
    );
  };
  const order: string[] = [];
  const visiting = new Set<string>();
  const visit = (table: string) => {
    if (order.includes(table)) return;
    if (visiting.has(table)) throw new Error(`Cyclic deletion dependency: ${table}`);
    visiting.add(table);
    for (const fk of foreignKeys)
      if (fk.parent === table && fk.child !== table && selected.has(fk.child)) visit(fk.child);
    visiting.delete(table);
    order.push(table);
  };
  for (const table of selected) visit(table);
  for (const table of order)
    await client.query(`DELETE FROM ${identifier(table)} d WHERE ${predicate(table, 'd')}`, [
      tenantId
    ]);
  return deletion;
}
