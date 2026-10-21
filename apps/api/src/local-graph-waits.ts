import type { SqliteDatabase } from '@keeco/storage';
import type { GraphWaitFacts, GraphWaitPersistence, GraphWaitState } from '@keeco/execution-plane';

/** Durable facts only. The shared graph driver remains the sole continuation authority. */
export class SqliteGraphWaitPersistence implements GraphWaitPersistence {
  private initialized: Promise<void> | undefined;
  constructor(private readonly db: SqliteDatabase) {}
  async ensureAndPoll(facts: GraphWaitFacts, now: Date): Promise<GraphWaitState> {
    await (this.initialized ??= this.db.migrate('graph-waits', 1, [
      {
        sql: `CREATE TABLE native_graph_waits(
      id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,run_id TEXT NOT NULL,request_key TEXT NOT NULL,
      node_id TEXT NOT NULL,node_kind TEXT NOT NULL,path_id TEXT NOT NULL,kind TEXT NOT NULL,
      not_before INTEGER NOT NULL,deadline INTEGER NOT NULL,configuration TEXT NOT NULL,input TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',payload TEXT,version INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,UNIQUE(run_id,request_key))`
      }
    ]));
    const instant = now.getTime();
    const result = await this.db.transaction([
      {
        sql: `INSERT INTO native_graph_waits(id,tenant_id,run_id,request_key,node_id,node_kind,path_id,kind,not_before,deadline,configuration,input,created_at,updated_at)
        SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? FROM agent_runs WHERE id=? AND tenant_id=? AND status='running'
        ON CONFLICT(run_id,request_key) DO NOTHING`,
        params: [
          facts.id,
          facts.tenant_id,
          facts.run_id,
          facts.request_key,
          facts.node_id,
          facts.node_kind,
          facts.path_id,
          facts.kind,
          facts.not_before.getTime(),
          facts.deadline.getTime(),
          JSON.stringify(facts.configuration),
          JSON.stringify(facts.input),
          instant,
          instant,
          facts.run_id,
          facts.tenant_id
        ]
      },
      {
        sql: `UPDATE native_graph_waits SET status=CASE
          WHEN NOT EXISTS(SELECT 1 FROM agent_runs WHERE id=? AND tenant_id=? AND status='running') THEN 'cancelled'
          WHEN kind='timer' AND not_before<=? AND not_before<=deadline THEN 'signalled' ELSE 'timed_out' END,
          version=version+1,updated_at=? WHERE run_id=? AND tenant_id=? AND request_key=? AND status='pending'
          AND (deadline<=? OR (kind='timer' AND not_before<=?) OR NOT EXISTS(SELECT 1 FROM agent_runs WHERE id=? AND tenant_id=? AND status='running'))`,
        params: [
          facts.run_id,
          facts.tenant_id,
          instant,
          instant,
          facts.run_id,
          facts.tenant_id,
          facts.request_key,
          instant,
          instant,
          facts.run_id,
          facts.tenant_id
        ]
      },
      {
        sql: 'SELECT status,payload FROM native_graph_waits WHERE run_id=? AND tenant_id=? AND request_key=?',
        params: [facts.run_id, facts.tenant_id, facts.request_key]
      }
    ]);
    const row = result[2]!.rows[0];
    return row
      ? {
          status: String(row.status),
          payload: row.payload === null ? null : JSON.parse(String(row.payload))
        }
      : { status: 'cancelled', payload: null };
  }
}
